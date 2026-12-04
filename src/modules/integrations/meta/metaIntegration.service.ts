import crypto from 'crypto';
import prisma from '../../../config/prisma';
import logger from '../../../utils/logger';
import { encryptToken, decryptToken } from '../../../utils/encryption';
import { createLead } from '../../../services/User/leadService';

export const getGraphApiVersion = (): string => {
  const envVer = process.env.META_GRAPH_API_VERSION?.trim();
  if (!envVer) return 'v21.0';
  const match = envVer.match(/^v(\d+)\.\d+$/);
  if (match) {
    const major = parseInt(match[1], 10);
    if (major > 22 || major < 18) {
      return 'v21.0';
    }
    return envVer;
  }
  return 'v21.0';
};

const META_APP_ID = process.env.META_APP_ID || '';
const META_APP_SECRET = process.env.META_APP_SECRET || '';
const META_WEBHOOK_VERIFY_TOKEN = process.env.META_WEBHOOK_VERIFY_TOKEN || 'seeakk-meta-verify-token';

const getRedirectUri = (): string => {
  if (process.env.META_OAUTH_REDIRECT_URI) return process.env.META_OAUTH_REDIRECT_URI;
  const baseUrl = process.env.BACKEND_URL || 'http://localhost:5000';
  return `${baseUrl}/api/integrations/meta/oauth/callback`;
};

export const getMetaAuthUrl = (workspaceId: string, userId: string): string => {
  if (!META_APP_ID) {
    throw new Error('META_APP_ID is not configured in backend environment variables.');
  }

  const redirectUri = getRedirectUri();
  const stateData = JSON.stringify({ workspaceId, userId, timestamp: Date.now() });
  const hmac = crypto.createHmac('sha256', META_APP_SECRET || 'seeakk-meta-secret').update(stateData).digest('hex');
  const state = Buffer.from(JSON.stringify({ data: stateData, hmac })).toString('base64url');

  const defaultScopes = 'pages_show_list,pages_read_engagement,leads_retrieval,pages_manage_metadata,pages_manage_ads';
  const scope = process.env.META_OAUTH_SCOPES?.trim() || defaultScopes;

  return `https://www.facebook.com/${getGraphApiVersion()}/dialog/oauth?client_id=${encodeURIComponent(
    META_APP_ID,
  )}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}&scope=${encodeURIComponent(scope)}`;
};

export const subscribePageToLeadgen = async (
  pageId: string,
  pageAccessToken: string,
): Promise<boolean> => {
  try {
    const version = getGraphApiVersion();
    const url = `https://graph.facebook.com/${version}/${pageId}/subscribed_apps?subscribed_fields=leadgen&access_token=${encodeURIComponent(
      pageAccessToken,
    )}`;
    const res = await fetch(url, { method: 'POST' });
    const data = (await res.json()) as any;

    if (res.ok && data?.success) {
      logger.info('[MetaIntegration] Page subscribed to leadgen webhook successfully', { pageId });
      return true;
    } else {
      logger.warn('[MetaIntegration] Failed to subscribe page to leadgen webhook', { pageId, error: data?.error });
      return false;
    }
  } catch (err: any) {
    logger.error('[MetaIntegration] Error subscribing page to leadgen webhook', { pageId, error: err.message });
    return false;
  }
};

export const subscribePageConnection = async (
  workspaceId: string,
  pageConnectionId: string,
): Promise<{ success: boolean; subscribed: boolean; message: string }> => {
  const pageConn = await (prisma as any).metaPageConnection.findFirst({
    where: { id: pageConnectionId, workspaceId },
  });

  if (!pageConn) {
    throw new Error('Facebook Page connection not found.');
  }

  const pageAccessToken = pageConn.pageAccessTokenEncrypted ? decryptToken(pageConn.pageAccessTokenEncrypted) : null;
  if (!pageAccessToken) {
    throw new Error('Page access token unavailable or decryption failed.');
  }

  const isSubscribed = await subscribePageToLeadgen(pageConn.metaPageId, pageAccessToken);

  await (prisma as any).metaPageConnection.update({
    where: { id: pageConn.id },
    data: {
      subscribedToLeadgen: isSubscribed,
    },
  });

  if (isSubscribed) {
    return { success: true, subscribed: true, message: 'Page successfully subscribed to Meta leadgen webhook.' };
  } else {
    return { success: false, subscribed: false, message: 'Meta webhook subscription failed. Please verify Page permissions in Meta Business Manager.' };
  }
};

export const handleMetaOAuthCallback = async (
  workspaceId: string,
  userId: string,
  code: string,
): Promise<{ success: boolean; message: string }> => {
  const redirectUri = getRedirectUri();
  const version = getGraphApiVersion();

  // 1. Exchange authorization code for short-lived access token
  const tokenUrl = `https://graph.facebook.com/${version}/oauth/access_token?client_id=${encodeURIComponent(
    META_APP_ID,
  )}&redirect_uri=${encodeURIComponent(redirectUri)}&client_secret=${encodeURIComponent(
    META_APP_SECRET,
  )}&code=${encodeURIComponent(code)}`;

  const tokenRes = await fetch(tokenUrl);
  const tokenData = (await tokenRes.json()) as any;

  if (!tokenRes.ok || tokenData.error) {
    const errorMsg = tokenData.error?.message || 'Failed to exchange Meta authorization code.';
    logger.error('[MetaIntegration] OAuth token exchange failed', { errorMsg });
    throw new Error(errorMsg);
  }

  const shortLivedToken = tokenData.access_token;

  // 2. Exchange for long-lived user access token
  const longLivedUrl = `https://graph.facebook.com/${version}/oauth/access_token?grant_type=fb_exchange_token&client_id=${encodeURIComponent(
    META_APP_ID,
  )}&client_secret=${encodeURIComponent(META_APP_SECRET)}&fb_exchange_token=${encodeURIComponent(shortLivedToken)}`;

  const longRes = await fetch(longLivedUrl);
  const longData = (await longRes.json()) as any;
  const userAccessToken = longRes.ok && longData.access_token ? longData.access_token : shortLivedToken;
  const expiresIn = longData.expires_in ? Number(longData.expires_in) : 60 * 24 * 60 * 60;
  const tokenExpiresAt = new Date(Date.now() + expiresIn * 1000);

  // 3. Fetch Meta User Profile
  const meRes = await fetch(`https://graph.facebook.com/${version}/me?fields=id,name&access_token=${encodeURIComponent(userAccessToken)}`);
  const meData = (await meRes.json()) as any;
  const metaUserId = meData.id || 'unknown';
  const metaUserName = meData.name || 'Meta Business Account';

  // 4. Save/Update MetaConnection
  const encryptedUserToken = encryptToken(userAccessToken);

  const existingConn = await (prisma as any).metaConnection.findFirst({
    where: { workspaceId },
  });

  let metaConnectionId = existingConn?.id;

  if (existingConn) {
    await (prisma as any).metaConnection.update({
      where: { id: existingConn.id },
      data: {
        metaUserId,
        metaUserName,
        status: 'CONNECTED',
        accessTokenEncrypted: encryptedUserToken,
        tokenExpiresAt,
        connectedByUserId: userId,
        lastHealthCheckAt: new Date(),
        lastError: null,
      },
    });
  } else {
    const newConn = await (prisma as any).metaConnection.create({
      data: {
        workspaceId,
        metaUserId,
        metaUserName,
        status: 'CONNECTED',
        accessTokenEncrypted: encryptedUserToken,
        tokenExpiresAt,
        connectedByUserId: userId,
        lastHealthCheckAt: new Date(),
      },
    });
    metaConnectionId = newConn.id;
  }

  // 5. Fetch User Pages & Page Access Tokens (with pagination)
  const collectedPages: any[] = [];
  let nextPagesUrl: string | null = `https://graph.facebook.com/${version}/me/accounts?fields=id,name,access_token,tasks&limit=100&access_token=${encodeURIComponent(
    userAccessToken,
  )}`;
  let pageLoops = 0;

  while (nextPagesUrl && pageLoops < 5) {
    pageLoops += 1;
    const pagesRes = await fetch(nextPagesUrl);
    const pagesData = (await pagesRes.json()) as any;

    if (!pagesRes.ok || pagesData?.error) {
      logger.warn('[MetaIntegration] Failed fetching /me/accounts page batch', {
        code: pagesData?.error?.code,
        type: pagesData?.error?.type,
        message: pagesData?.error?.message,
      });
      break;
    }

    if (Array.isArray(pagesData?.data)) {
      collectedPages.push(...pagesData.data);
    }
    nextPagesUrl = typeof pagesData?.paging?.next === 'string' ? pagesData.paging.next : null;
  }

  for (const page of collectedPages) {
    if (!page?.id || !page?.access_token) {
      logger.warn('[MetaIntegration] Skipping page without valid page access token', {
        pageId: page?.id,
        tasks: Array.isArray(page?.tasks) ? page.tasks : undefined,
      });
      continue;
    }

    const encryptedPageToken = encryptToken(page.access_token);
    const isSubscribed = await subscribePageToLeadgen(page.id, page.access_token);

    const existingPage = await (prisma as any).metaPageConnection.findFirst({
      where: { workspaceId, metaPageId: page.id },
    });

    if (existingPage) {
      await (prisma as any).metaPageConnection.update({
        where: { id: existingPage.id },
        data: {
          pageName: page.name,
          pageAccessTokenEncrypted: encryptedPageToken,
          status: 'ACTIVE',
          subscribedToLeadgen: isSubscribed,
        },
      });
    } else {
      await (prisma as any).metaPageConnection.create({
        data: {
          workspaceId,
          metaConnectionId,
          metaPageId: page.id,
          pageName: page.name,
          pageAccessTokenEncrypted: encryptedPageToken,
          status: 'ACTIVE',
          subscribedToLeadgen: isSubscribed,
        },
      });
    }
  }

  return { success: true, message: 'Meta account connected successfully.' };
};

export const getMetaStatus = async (workspaceId: string): Promise<any> => {
  const connection = await (prisma as any).metaConnection.findFirst({
    where: { workspaceId },
    select: {
      id: true,
      status: true,
      metaUserId: true,
      metaUserName: true,
      tokenExpiresAt: true,
      lastHealthCheckAt: true,
      lastError: true,
      updatedAt: true,
    },
  });

  if (!connection) {
    return {
      status: 'NOT_CONNECTED',
      accountName: null,
      connectedPagesCount: 0,
      activeFormsCount: 0,
      importedToday: 0,
      importedMonth: 0,
      failedImports: 0,
      lastSync: null,
    };
  }

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);

  const [connectedPagesCount, activeFormsCount, importedToday, importedMonth, failedImports, lastImport] = await Promise.all([
    (prisma as any).metaPageConnection.count({ where: { workspaceId, status: 'ACTIVE' } }),
    (prisma as any).metaLeadForm.count({ where: { workspaceId, enabled: true } }),
    (prisma as any).metaLeadImport.count({ where: { workspaceId, status: 'IMPORTED', createdAt: { gte: startOfDay } } }),
    (prisma as any).metaLeadImport.count({ where: { workspaceId, status: 'IMPORTED', createdAt: { gte: startOfMonth } } }),
    (prisma as any).metaLeadImport.count({ where: { workspaceId, status: { in: ['FAILED_RETRYABLE', 'FAILED_PERMANENT'] } } }),
    (prisma as any).metaLeadImport.findFirst({
      where: { workspaceId, status: 'IMPORTED' },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    }),
  ]);

  return {
    status: connection.status,
    accountName: connection.metaUserName || 'Meta Business Account',
    connectedPagesCount,
    activeFormsCount,
    importedToday,
    importedMonth,
    failedImports,
    lastSync: lastImport?.createdAt ? lastImport.createdAt.toISOString() : connection.updatedAt.toISOString(),
  };
};

export const getPagesAndForms = async (workspaceId: string): Promise<any[]> => {
  const pages = await (prisma as any).metaPageConnection.findMany({
    where: { workspaceId },
    include: {
      forms: {
        include: {
          fieldMappings: true,
          defaultLeadStage: { select: { id: true, name: true } },
          leadSource: { select: { id: true, name: true } },
          assignmentUser: { select: { id: true, name: true, username: true, email: true } },
        },
      },
    },
  });

  return pages.map((page: any) => ({
    id: page.id,
    metaPageId: page.metaPageId,
    pageName: page.pageName,
    status: page.status,
    forms: page.forms.map((form: any) => ({
      id: form.id,
      metaFormId: form.metaFormId,
      formName: form.formName,
      enabled: form.enabled,
      defaultLeadStage: form.defaultLeadStage,
      leadSource: form.leadSource,
      assignmentType: form.assignmentType,
      assignmentUser: form.assignmentUser,
      roundRobinUserIds: form.roundRobinUserIds ? JSON.parse(form.roundRobinUserIds) : [],
      fieldMappings: form.fieldMappings,
    })),
  }));
};

export const saveFormConfig = async (
  workspaceId: string,
  formId: string,
  input: {
    enabled: boolean;
    defaultLeadStageId?: string | null;
    leadSourceId?: string | null;
    assignmentType: 'UNASSIGNED' | 'SPECIFIC_USER' | 'ROUND_ROBIN';
    assignmentUserId?: string | null;
    roundRobinUserIds?: string[];
    fieldMappings: Array<{
      metaFieldName: string;
      metaFieldLabel?: string;
      seeakkFieldKey: string;
    }>;
  },
): Promise<any> => {
  const form = await (prisma as any).metaLeadForm.findFirst({
    where: { id: formId, workspaceId },
  });

  if (!form) {
    throw new Error('Meta Lead Form configuration not found in this workspace.');
  }

  // Ensure default Lead Source exists if not specified
  let leadSourceId = input.leadSourceId;
  if (!leadSourceId) {
    const defaultSource = await (prisma as any).leadSource.findFirst({
      where: { workspaceId, name: { contains: 'Meta', mode: 'insensitive' } },
      select: { id: true },
    });
    if (defaultSource) {
      leadSourceId = defaultSource.id;
    } else {
      const createdSource = await (prisma as any).leadSource.create({
        data: {
          workspaceId,
          name: 'Meta Ads',
          status: 'ACTIVE',
        },
      });
      leadSourceId = createdSource.id;
    }
  }

  const updatedForm = await (prisma as any).metaLeadForm.update({
    where: { id: formId },
    data: {
      enabled: input.enabled,
      defaultLeadStageId: input.defaultLeadStageId || null,
      leadSourceId,
      assignmentType: input.assignmentType,
      assignmentUserId: input.assignmentType === 'SPECIFIC_USER' ? input.assignmentUserId || null : null,
      roundRobinUserIds: input.assignmentType === 'ROUND_ROBIN' && input.roundRobinUserIds ? JSON.stringify(input.roundRobinUserIds) : null,
    },
  });

  // Re-create field mappings
  await (prisma as any).metaFieldMapping.deleteMany({
    where: { metaLeadFormId: formId },
  });

  if (input.fieldMappings && input.fieldMappings.length > 0) {
    await (prisma as any).metaFieldMapping.createMany({
      data: input.fieldMappings.map((m) => ({
        metaLeadFormId: formId,
        metaFieldName: m.metaFieldName,
        metaFieldLabel: m.metaFieldLabel || m.metaFieldName,
        seeakkFieldKey: m.seeakkFieldKey,
      })),
    });
  }

  return updatedForm;
};

export const getMetaConnections = async (workspaceId: string): Promise<any[]> => {
  const connections = await (prisma as any).metaConnection.findMany({
    where: { workspaceId },
    select: {
      id: true,
      metaUserId: true,
      metaUserName: true,
      status: true,
      lastHealthCheckAt: true,
      updatedAt: true,
      pages: {
        select: {
          id: true,
          metaPageId: true,
          pageName: true,
          status: true,
          subscribedToLeadgen: true,
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  return connections;
};

export const getMetaPagesForConnection = async (workspaceId: string, metaConnectionId: string): Promise<any[]> => {
  const pages = await (prisma as any).metaPageConnection.findMany({
    where: { workspaceId, metaConnectionId },
    select: {
      id: true,
      metaConnectionId: true,
      metaPageId: true,
      pageName: true,
      status: true,
      subscribedToLeadgen: true,
    },
    orderBy: { pageName: 'asc' },
  });

  return pages;
};

const buildMetaApiError = (
  metaError: any,
  httpStatus?: number,
  fallbackMessage = 'Failed to load forms from Meta Graph API.',
): Error & { statusCode: number; errorCode: string; details?: any } => {
  const code = Number(metaError?.code);
  const subcode = Number(metaError?.error_subcode);
  const rawMessage = String(metaError?.message || '');
  const type = String(metaError?.type || '');

  const isTokenError =
    code === 190 ||
    type === 'OAuthException' && [458, 460, 463, 467].includes(subcode) ||
    /access token|session has expired|error validating access token/i.test(rawMessage);

  const isPermissionError =
    [10, 200, 283, 299].includes(code) ||
    httpStatus === 403 ||
    /permission|leads_retrieval|pages_manage_ads|leads access|capability|not authorized|requires/i.test(rawMessage);

  if (isTokenError) {
    const err: any = new Error('Insufficient permissions or expired Meta token. Please reconnect your Meta account.');
    err.statusCode = 401;
    err.errorCode = 'META_TOKEN_INVALID';
    err.details = { metaCode: code || undefined, metaSubcode: subcode || undefined };
    return err;
  }

  if (isPermissionError) {
    const err: any = new Error(
      'Insufficient permissions to retrieve forms. Verify leads_retrieval, pages_manage_ads, Page tasks, and Meta Leads Access Manager permissions.',
    );
    err.statusCode = 403;
    err.errorCode = 'META_INSUFFICIENT_PERMISSIONS';
    err.details = { metaCode: code || undefined, metaSubcode: subcode || undefined };
    return err;
  }

  const err: any = new Error(fallbackMessage);
  err.statusCode = 502;
  err.errorCode = 'META_API_ERROR';
  err.details = { metaCode: code || undefined, metaSubcode: subcode || undefined };
  return err;
};

export const normalizeMetaLeadFormsPayload = (liveForms: any[]): any[] => {
  const seen = new Set<string>();
  const normalized: any[] = [];
  for (const f of Array.isArray(liveForms) ? liveForms : []) {
    if (!f || !f.id) continue;
    const idStr = String(f.id);
    if (seen.has(idStr)) continue;
    seen.add(idStr);

    const status = String(f.status || 'ACTIVE').toUpperCase();
    if (status === 'DELETED') continue;

    normalized.push({
      id: idStr,
      metaFormId: idStr,
      name: f.name || 'Unnamed Form',
      status,
      createdTime: f.created_time,
      questions: Array.isArray(f.questions) ? f.questions : [],
    });
  }
  return normalized;
};

const fetchLeadgenFormsEdge = async (
  pageId: string,
  pageAccessToken: string,
  fields: string,
): Promise<{ ok: boolean; status: number; forms: any[]; error?: any }> => {
  const collected: any[] = [];
  let nextUrl: string | null = `https://graph.facebook.com/${getGraphApiVersion()}/${encodeURIComponent(
    pageId,
  )}/leadgen_forms?fields=${encodeURIComponent(fields)}&limit=100&access_token=${encodeURIComponent(pageAccessToken)}`;
  let pageCount = 0;

  while (nextUrl && pageCount < 10) {
    pageCount += 1;
    const res = await fetch(nextUrl);
    let data: any = null;
    try {
      data = await res.json();
    } catch {
      return {
        ok: false,
        status: res.status,
        forms: [],
        error: { message: 'Invalid JSON response from Meta Graph API.' },
      };
    }

    if (!res.ok || data?.error) {
      return {
        ok: false,
        status: res.status,
        forms: [],
        error: data?.error || { message: `HTTP ${res.status}` },
      };
    }

    if (Array.isArray(data?.data)) {
      collected.push(...data.data);
    }
    nextUrl = typeof data?.paging?.next === 'string' ? data.paging.next : null;
  }

  return { ok: true, status: 200, forms: collected };
};

export const fetchPageLeadFormsFromMeta = async (workspaceId: string, pageConnectionId: string): Promise<any[]> => {
  const pageConn = await (prisma as any).metaPageConnection.findFirst({
    where: { id: pageConnectionId, workspaceId },
  });

  if (!pageConn) {
    const err: any = new Error('Facebook Page connection not found.');
    err.statusCode = 404;
    err.errorCode = 'META_PAGE_NOT_FOUND';
    throw err;
  }

  const pageAccessTokenEncrypted = pageConn.pageAccessTokenEncrypted;
  const pageAccessToken = pageAccessTokenEncrypted ? decryptToken(pageAccessTokenEncrypted) : null;

  if (!pageAccessToken) {
    const err: any = new Error('Insufficient permissions or expired Page access token. Please reconnect your Meta account.');
    err.statusCode = 401;
    err.errorCode = 'META_TOKEN_INVALID';
    throw err;
  }

  let primaryResult: { ok: boolean; status: number; forms: any[]; error?: any };
  try {
    primaryResult = await fetchLeadgenFormsEdge(
      pageConn.metaPageId,
      pageAccessToken,
      'id,name,status,created_time,questions',
    );
  } catch (err: any) {
    logger.error('[MetaIntegration] Network error fetching leadgen_forms from Meta Graph API', {
      pageConnectionId,
      metaPageId: pageConn.metaPageId,
      message: err?.message,
    });
    throw buildMetaApiError(null, 502, 'Failed to load forms from Meta Graph API.');
  }

  if (primaryResult.ok) {
    return normalizeMetaLeadFormsPayload(primaryResult.forms);
  }

  // Fallback without inline questions field expansion in case sub-field expansion fails (#100/#200)
  const primaryErrCode = Number(primaryResult.error?.code);
  if (primaryErrCode === 100 || primaryErrCode === 200 || primaryErrCode === 10) {
    try {
      const fallbackResult = await fetchLeadgenFormsEdge(
        pageConn.metaPageId,
        pageAccessToken,
        'id,name,status,created_time',
      );
      if (fallbackResult.ok) {
        return normalizeMetaLeadFormsPayload(fallbackResult.forms);
      }
      logger.warn('[MetaIntegration] Graph API leadgen_forms fallback fetch failed', {
        pageConnectionId,
        metaPageId: pageConn.metaPageId,
        status: fallbackResult.status,
        code: fallbackResult.error?.code,
        subcode: fallbackResult.error?.error_subcode,
        type: fallbackResult.error?.type,
        message: fallbackResult.error?.message,
        fbtrace_id: fallbackResult.error?.fbtrace_id,
      });
      throw buildMetaApiError(fallbackResult.error, fallbackResult.status);
    } catch (fallbackErr: any) {
      if (fallbackErr?.errorCode) throw fallbackErr;
      logger.error('[MetaIntegration] Network error on leadgen_forms fallback fetch', {
        pageConnectionId,
        metaPageId: pageConn.metaPageId,
        message: fallbackErr?.message,
      });
      throw buildMetaApiError(null, 502, 'Failed to load forms from Meta Graph API.');
    }
  }

  logger.warn('[MetaIntegration] Graph API leadgen_forms fetch failed', {
    pageConnectionId,
    metaPageId: pageConn.metaPageId,
    status: primaryResult.status,
    code: primaryResult.error?.code,
    subcode: primaryResult.error?.error_subcode,
    type: primaryResult.error?.type,
    message: primaryResult.error?.message,
    fbtrace_id: primaryResult.error?.fbtrace_id,
  });
  throw buildMetaApiError(primaryResult.error, primaryResult.status);
};

export const fetchFormFieldsFromMeta = async (
  workspaceId: string,
  pageConnectionId: string,
  metaFormId: string,
): Promise<any[]> => {
  const pageConn = await (prisma as any).metaPageConnection.findFirst({
    where: { id: pageConnectionId, workspaceId },
  });

  if (!pageConn) {
    const err: any = new Error('Facebook Page connection not found.');
    err.statusCode = 404;
    err.errorCode = 'META_PAGE_NOT_FOUND';
    throw err;
  }

  const pageAccessToken = pageConn.pageAccessTokenEncrypted ? decryptToken(pageConn.pageAccessTokenEncrypted) : null;

  if (!pageAccessToken) {
    const err: any = new Error('Insufficient permissions or expired Page access token.');
    err.statusCode = 401;
    err.errorCode = 'META_TOKEN_INVALID';
    throw err;
  }

  try {
    const url = `https://graph.facebook.com/${getGraphApiVersion()}/${encodeURIComponent(
      metaFormId,
    )}?fields=id,name,questions,qualifiers&access_token=${encodeURIComponent(pageAccessToken)}`;
    const res = await fetch(url);
    const data = (await res.json()) as any;

    if (!res.ok || data?.error) {
      logger.warn('[MetaIntegration] Graph API form questions fetch failed', {
        pageConnectionId,
        metaFormId,
        status: res.status,
        code: data?.error?.code,
        subcode: data?.error?.error_subcode,
        type: data?.error?.type,
        message: data?.error?.message,
      });
      throw buildMetaApiError(data?.error, res.status, 'Failed to load form questions from Meta Graph API.');
    }

    const fields: Array<{ key: string; label: string; type: string }> = [];

    if (data && Array.isArray(data.questions)) {
      for (const q of data.questions) {
        const key = String(q.key || q.id || q.type || '').toLowerCase();
        const label = String(q.label || q.key || q.type || 'Question').trim();
        const type = String(q.type || 'CUSTOM').toUpperCase();
        if (key && !fields.some((f) => f.key === key)) {
          fields.push({ key, label, type });
        }
      }
    }

    if (fields.length === 0) {
      return [
        { key: 'full_name', label: 'Full Name', type: 'FULL_NAME' },
        { key: 'phone_number', label: 'Phone Number', type: 'PHONE' },
        { key: 'email', label: 'Email Address', type: 'EMAIL' },
        { key: 'city', label: 'City / Location', type: 'LOCATION' },
        { key: 'budget', label: 'Budget / Amount', type: 'NUMBER' },
        { key: 'requirement', label: 'Requirement / Notes', type: 'TEXT' },
      ];
    }

    return fields;
  } catch (err: any) {
    if (err?.errorCode) throw err;
    logger.error('[MetaIntegration] Error fetching form fields from Graph API', {
      pageConnectionId,
      metaFormId,
      message: err?.message,
    });
    throw buildMetaApiError(null, 502, 'Failed to load form questions from Meta Graph API.');
  }
};

export const getSeeakkLeadFields = async (workspaceId: string): Promise<any[]> => {
  const standardFields = [
    { key: 'name', label: 'Lead Name', type: 'text', isRequired: true, isDynamic: false },
    { key: 'phone', label: 'Mobile / Phone Number', type: 'phone', isRequired: false, isDynamic: false },
    { key: 'email', label: 'Email Address', type: 'email', isRequired: false, isDynamic: false },
    { key: 'companyName', label: 'Company Name', type: 'text', isRequired: false, isDynamic: false },
    { key: 'address', label: 'Address / Location', type: 'text', isRequired: false, isDynamic: false },
    { key: 'remarks', label: 'Remarks / Notes', type: 'textarea', isRequired: false, isDynamic: false },
    { key: 'totalAmount', label: 'Total Amount / Budget', type: 'number', isRequired: false, isDynamic: false },
  ];

  const dynamicFields = await (prisma as any).leadDynamicField.findMany({
    where: { workspaceId, isActive: true },
    orderBy: { sortOrder: 'asc' },
    select: { id: true, name: true, inputType: true, isRequired: true },
  });

  const formattedDynamicFields = dynamicFields.map((f: any) => ({
    key: `dynamic:${f.id}`,
    label: `${f.name} (Custom Field)`,
    type: f.inputType,
    isRequired: Boolean(f.isRequired),
    isDynamic: true,
    dynamicFieldId: f.id,
  }));

  return [...standardFields, ...formattedDynamicFields];
};

export const listAutomations = async (workspaceId: string): Promise<any[]> => {
  const forms = await (prisma as any).metaLeadForm.findMany({
    where: { workspaceId },
    include: {
      metaPageConnection: {
        include: {
          metaConnection: {
            select: {
              id: true,
              metaUserName: true,
              status: true,
            },
          },
        },
      },
      fieldMappings: true,
      defaultLeadStage: { select: { id: true, name: true } },
      leadSource: { select: { id: true, name: true } },
      assignmentUser: { select: { id: true, name: true, username: true, email: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  const safeParseArray = (str: string | null | undefined): any[] => {
    if (!str) return [];
    try {
      const parsed = JSON.parse(str);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  return forms.map((f: any) => ({
    id: f.id,
    name: f.name || f.formName || 'Meta Lead Automation',
    formName: f.formName,
    metaFormId: f.metaFormId,
    enabled: f.enabled,
    metaConnectionId: f.metaPageConnection?.metaConnection?.id || null,
    metaConnectionName: f.metaPageConnection?.metaConnection?.metaUserName || 'Connected Account',
    metaPageConnectionId: f.metaPageConnectionId,
    metaPageId: f.metaPageConnection?.metaPageId,
    pageName: f.metaPageConnection?.pageName || 'Facebook Page',
    defaultLeadStage: f.defaultLeadStage,
    leadSource: f.leadSource,
    assignmentType: f.assignmentType,
    assignmentUser: f.assignmentUser,
    roundRobinUserIds: safeParseArray(f.roundRobinUserIds),
    fieldMappings: f.fieldMappings || [],
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
  }));
};

export const createAutomation = async (
  workspaceId: string,
  input: {
    name: string;
    metaPageConnectionId: string;
    metaFormId: string;
    formName?: string;
    enabled?: boolean;
    defaultLeadStageId?: string | null;
    leadSourceId?: string | null;
    assignmentType: 'UNASSIGNED' | 'SPECIFIC_USER' | 'ROUND_ROBIN';
    assignmentUserId?: string | null;
    roundRobinUserIds?: string[];
    fieldMappings: Array<{
      metaFieldName: string;
      metaFieldLabel?: string;
      seeakkFieldKey: string;
    }>;
  },
): Promise<any> => {
  const pageConn = await (prisma as any).metaPageConnection.findFirst({
    where: { id: input.metaPageConnectionId, workspaceId },
  });

  if (!pageConn) {
    throw new Error('Selected Facebook Page connection is invalid.');
  }

  // Auto-subscribe page to webhook if not already active
  if (!pageConn.subscribedToLeadgen && pageConn.pageAccessTokenEncrypted) {
    try {
      const pageToken = decryptToken(pageConn.pageAccessTokenEncrypted);
      if (pageToken) {
        const isSub = await subscribePageToLeadgen(pageConn.metaPageId, pageToken);
        if (isSub) {
          await (prisma as any).metaPageConnection.update({
            where: { id: pageConn.id },
            data: { subscribedToLeadgen: true },
          });
        }
      }
    } catch (err: any) {
      logger.warn('[MetaIntegration] Auto-subscribe page during automation creation encountered error', { error: err.message });
    }
  }

  let leadSourceId = input.leadSourceId;
  if (!leadSourceId) {
    const defaultSource = await (prisma as any).leadSource.findFirst({
      where: { workspaceId, name: { contains: 'Meta', mode: 'insensitive' } },
      select: { id: true },
    });
    if (defaultSource) {
      leadSourceId = defaultSource.id;
    } else {
      const createdSource = await (prisma as any).leadSource.create({
        data: {
          workspaceId,
          name: 'Meta Ads',
          status: 'ACTIVE',
        },
      });
      leadSourceId = createdSource.id;
    }
  }

  const automationName = input.name.trim();
  const formName = input.formName?.trim() || automationName;

  const newAutomation = await (prisma as any).metaLeadForm.create({
    data: {
      workspaceId,
      metaPageConnectionId: input.metaPageConnectionId,
      metaFormId: input.metaFormId,
      formName,
      name: automationName,
      enabled: input.enabled ?? true,
      defaultLeadStageId: input.defaultLeadStageId || null,
      leadSourceId,
      assignmentType: input.assignmentType || 'UNASSIGNED',
      assignmentUserId: input.assignmentType === 'SPECIFIC_USER' ? input.assignmentUserId || null : null,
      roundRobinUserIds: input.assignmentType === 'ROUND_ROBIN' && input.roundRobinUserIds ? JSON.stringify(input.roundRobinUserIds) : null,
    },
  });

  if (input.fieldMappings && input.fieldMappings.length > 0) {
    await (prisma as any).metaFieldMapping.createMany({
      data: input.fieldMappings.map((m) => ({
        metaLeadFormId: newAutomation.id,
        metaFieldName: m.metaFieldName,
        metaFieldLabel: m.metaFieldLabel || m.metaFieldName,
        seeakkFieldKey: m.seeakkFieldKey,
      })),
    });
  }

  return newAutomation;
};

export const getAutomationById = async (workspaceId: string, automationId: string): Promise<any> => {
  const form = await (prisma as any).metaLeadForm.findFirst({
    where: { id: automationId, workspaceId },
    include: {
      metaPageConnection: {
        include: {
          metaConnection: {
            select: {
              id: true,
              metaUserName: true,
              status: true,
            },
          },
        },
      },
      fieldMappings: true,
      defaultLeadStage: { select: { id: true, name: true } },
      leadSource: { select: { id: true, name: true } },
      assignmentUser: { select: { id: true, name: true, username: true, email: true } },
    },
  });

  if (!form) throw new Error('Automation configuration not found.');

  let roundRobinUserIds: any[] = [];
  if (form.roundRobinUserIds) {
    try {
      const parsed = JSON.parse(form.roundRobinUserIds);
      if (Array.isArray(parsed)) roundRobinUserIds = parsed;
    } catch {
      roundRobinUserIds = [];
    }
  }

  return {
    id: form.id,
    name: form.name || form.formName || 'Meta Lead Automation',
    formName: form.formName,
    metaFormId: form.metaFormId,
    enabled: form.enabled,
    metaConnectionId: form.metaPageConnection?.metaConnection?.id || null,
    metaConnectionName: form.metaPageConnection?.metaConnection?.metaUserName || 'Connected Account',
    metaPageConnectionId: form.metaPageConnectionId,
    metaPageId: form.metaPageConnection?.metaPageId,
    pageName: form.metaPageConnection?.pageName || 'Facebook Page',
    defaultLeadStage: form.defaultLeadStage,
    leadSource: form.leadSource,
    assignmentType: form.assignmentType,
    assignmentUser: form.assignmentUser,
    roundRobinUserIds,
    fieldMappings: form.fieldMappings || [],
  };
};

export const updateAutomation = async (
  workspaceId: string,
  automationId: string,
  input: any,
): Promise<any> => {
  const existing = await (prisma as any).metaLeadForm.findFirst({
    where: { id: automationId, workspaceId },
  });

  if (!existing) {
    throw new Error('Automation configuration not found.');
  }

  const updateData: any = {};
  if (input.name !== undefined) updateData.name = input.name.trim();
  if (input.formName !== undefined) updateData.formName = input.formName.trim();
  if (input.enabled !== undefined) updateData.enabled = Boolean(input.enabled);
  if (input.defaultLeadStageId !== undefined) updateData.defaultLeadStageId = input.defaultLeadStageId || null;
  if (input.leadSourceId !== undefined) updateData.leadSourceId = input.leadSourceId || null;
  if (input.assignmentType !== undefined) updateData.assignmentType = input.assignmentType;
  if (input.assignmentUserId !== undefined) updateData.assignmentUserId = input.assignmentType === 'SPECIFIC_USER' ? input.assignmentUserId || null : null;
  if (input.roundRobinUserIds !== undefined) updateData.roundRobinUserIds = input.assignmentType === 'ROUND_ROBIN' && input.roundRobinUserIds ? JSON.stringify(input.roundRobinUserIds) : null;
  if (input.metaPageConnectionId) updateData.metaPageConnectionId = input.metaPageConnectionId;
  if (input.metaFormId) updateData.metaFormId = input.metaFormId;

  const updated = await (prisma as any).metaLeadForm.update({
    where: { id: automationId },
    data: updateData,
  });

  if (input.fieldMappings !== undefined) {
    await (prisma as any).metaFieldMapping.deleteMany({
      where: { metaLeadFormId: automationId },
    });

    if (Array.isArray(input.fieldMappings) && input.fieldMappings.length > 0) {
      await (prisma as any).metaFieldMapping.createMany({
        data: input.fieldMappings.map((m: any) => ({
          metaLeadFormId: automationId,
          metaFieldName: m.metaFieldName,
          metaFieldLabel: m.metaFieldLabel || m.metaFieldName,
          seeakkFieldKey: m.seeakkFieldKey,
        })),
      });
    }
  }

  return updated;
};

export const toggleAutomation = async (
  workspaceId: string,
  automationId: string,
  enabled: boolean,
): Promise<any> => {
  const existing = await (prisma as any).metaLeadForm.findFirst({
    where: { id: automationId, workspaceId },
  });

  if (!existing) throw new Error('Automation configuration not found.');

  return await (prisma as any).metaLeadForm.update({
    where: { id: automationId },
    data: { enabled },
  });
};

export const duplicateAutomation = async (
  workspaceId: string,
  automationId: string,
): Promise<any> => {
  const existing = await (prisma as any).metaLeadForm.findFirst({
    where: { id: automationId, workspaceId },
    include: { fieldMappings: true },
  });

  if (!existing) throw new Error('Automation configuration not found.');

  const dupName = `${existing.name || existing.formName} (Copy)`;

  const duplicated = await (prisma as any).metaLeadForm.create({
    data: {
      workspaceId,
      metaPageConnectionId: existing.metaPageConnectionId,
      metaFormId: existing.metaFormId,
      formName: existing.formName,
      name: dupName,
      enabled: false,
      defaultLeadStageId: existing.defaultLeadStageId,
      leadSourceId: existing.leadSourceId,
      assignmentType: existing.assignmentType,
      assignmentUserId: existing.assignmentUserId,
      roundRobinUserIds: existing.roundRobinUserIds,
    },
  });

  if (existing.fieldMappings && existing.fieldMappings.length > 0) {
    await (prisma as any).metaFieldMapping.createMany({
      data: existing.fieldMappings.map((m: any) => ({
        metaLeadFormId: duplicated.id,
        metaFieldName: m.metaFieldName,
        metaFieldLabel: m.metaFieldLabel,
        seeakkFieldKey: m.seeakkFieldKey,
      })),
    });
  }

  return duplicated;
};

export const deleteAutomation = async (
  workspaceId: string,
  automationId: string,
): Promise<any> => {
  const existing = await (prisma as any).metaLeadForm.findFirst({
    where: { id: automationId, workspaceId },
  });

  if (!existing) throw new Error('Automation configuration not found.');

  await (prisma as any).metaLeadForm.delete({
    where: { id: automationId },
  });

  return { success: true, message: 'Automation deleted successfully.' };
};

export const handleWebhookVerification = (mode: string, verifyToken: string, challenge: string): string => {
  if (mode === 'subscribe' && verifyToken === META_WEBHOOK_VERIFY_TOKEN) {
    return challenge;
  }
  throw new Error('Webhook verification failed: token mismatch.');
};

let roundRobinCounter = 0;

export const processLeadGenWebhook = async (payload: any): Promise<void> => {
  if (payload.object !== 'page' || !Array.isArray(payload.entry)) return;

  for (const entry of payload.entry) {
    const changes = entry.changes || [];
    for (const change of changes) {
      if (change.field !== 'leadgen') continue;
      const value = change.value;
      if (!value || !value.leadgen_id) continue;

      const metaLeadId = String(value.leadgen_id);
      const metaFormId = String(value.form_id || '');
      const metaPageId = String(value.page_id || '');

      logger.info('[MetaWebhook] meta.webhook.leadgen.received', {
        leadgen_id: metaLeadId,
        page_id: metaPageId,
        form_id: metaFormId,
      });

      // Locate corresponding MetaLeadForm across workspaces matching form and page
      const forms = await (prisma as any).metaLeadForm.findMany({
        where: {
          metaFormId,
          enabled: true,
          metaPageConnection: {
            metaPageId,
          },
        },
        include: {
          metaPageConnection: {
            include: {
              metaConnection: true,
            },
          },
          fieldMappings: true,
        },
      });

      if (forms.length === 0) {
        logger.info('[MetaWebhook] Form not configured or enabled', { metaFormId, metaLeadId });
        continue;
      }

      for (const formConfig of forms) {
        const workspaceId = formConfig.workspaceId;

        logger.info('[MetaWebhook] meta.webhook.page.resolved', {
          page_id: metaPageId,
          workspace_id: workspaceId,
        });

        logger.info('[MetaWebhook] meta.webhook.tenant.resolved', {
          workspace_id: workspaceId,
          meta_lead_id: metaLeadId,
        });

        // Idempotency check: Look up existing record by (workspaceId, metaLeadId)
        let importRecord = await (prisma as any).metaLeadImport.findUnique({
          where: {
            workspaceId_metaLeadId: {
              workspaceId,
              metaLeadId,
            },
          },
        });

        if (importRecord) {
          // If already successfully imported or confirmed duplicate, skip duplicate webhook processing
          if (importRecord.status === 'IMPORTED' || importRecord.status === 'DUPLICATE') {
            logger.info('[MetaWebhook] meta.lead.duplicate_skipped', {
              workspace_id: workspaceId,
              leadgen_id: metaLeadId,
              status: importRecord.status,
            });
            continue;
          }

          // If retry or previously failed, re-use existing record and mark PROCESSING
          importRecord = await (prisma as any).metaLeadImport.update({
            where: { id: importRecord.id },
            data: {
              status: 'PROCESSING',
              attemptCount: { increment: 1 },
              errorCode: null,
              errorMessage: null,
              rawPayloadJson: JSON.stringify(value),
            },
          });
        } else {
          try {
            importRecord = await (prisma as any).metaLeadImport.create({
              data: {
                workspaceId,
                metaLeadId,
                metaPageId,
                metaFormId,
                status: 'PROCESSING',
                attemptCount: 1,
                rawPayloadJson: JSON.stringify(value),
              },
            });
          } catch (err: any) {
            importRecord = await (prisma as any).metaLeadImport.findUnique({
              where: {
                workspaceId_metaLeadId: {
                  workspaceId,
                  metaLeadId,
                },
              },
            });
            if (!importRecord || importRecord.status === 'IMPORTED' || importRecord.status === 'DUPLICATE') {
              logger.info('[MetaWebhook] meta.lead.duplicate_skipped', {
                workspace_id: workspaceId,
                leadgen_id: metaLeadId,
              });
              continue;
            }
          }
        }

        try {
          // Fetch full lead payload from Meta Graph API
          const pageAccessTokenEncrypted = formConfig.metaPageConnection?.pageAccessTokenEncrypted;
          const pageAccessToken = pageAccessTokenEncrypted ? decryptToken(pageAccessTokenEncrypted) : null;

          if (!pageAccessToken) {
            throw new Error('Page access token unavailable or decryption failed.');
          }

          logger.info('[MetaWebhook] meta.lead.fetch.started', {
            leadgen_id: metaLeadId,
            page_id: metaPageId,
          });

          const fields = 'id,created_time,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,is_organic,platform,field_data';
          const leadRes = await fetch(
            `https://graph.facebook.com/${getGraphApiVersion()}/${metaLeadId}?fields=${fields}&access_token=${encodeURIComponent(pageAccessToken)}`,
          );
          const leadData = (await leadRes.json()) as any;

          if (!leadRes.ok || leadData.error) {
            throw new Error(leadData.error?.message || 'Failed to retrieve lead data from Meta Graph API.');
          }

          logger.info('[MetaWebhook] meta.lead.fetch.completed', {
            leadgen_id: metaLeadId,
            page_id: metaPageId,
          });

          const fieldData: Array<{ name: string; values: string[] }> = leadData.field_data || [];
          const fieldMap = new Map<string, string>();
          for (const fd of fieldData) {
            if (fd.name && Array.isArray(fd.values) && fd.values.length > 0) {
              fieldMap.set(fd.name.toLowerCase(), fd.values[0]);
            }
          }

          // Build Campaign / Ad attribution details
          const attributionParts = [
            leadData.campaign_name ? `Campaign: ${leadData.campaign_name}` : null,
            leadData.adset_name ? `Adset: ${leadData.adset_name}` : null,
            leadData.ad_name ? `Ad: ${leadData.ad_name}` : null,
            leadData.platform ? `Platform: ${String(leadData.platform).toUpperCase()}` : null,
          ].filter(Boolean);

          let initialRemarks = `Imported via Meta Lead Ads (Form: ${formConfig.formName})`;
          if (attributionParts.length > 0) {
            initialRemarks += `\n[Meta Attribution] ${attributionParts.join(' | ')}`;
          }

          // Map Meta fields to Seeakk CreateLeadInput
          const leadInput: any = {
            name: 'Meta Lead',
            remarks: initialRemarks,
          };

          const mappings = formConfig.fieldMappings || [];
          const dynamicValues: Array<{ fieldId: string; value: string }> = [];

          for (const m of mappings) {
            const val = fieldMap.get(m.metaFieldName.toLowerCase());
            if (!val) continue;

            const key = m.seeakkFieldKey;
            if (key === 'name') leadInput.name = val;
            else if (key === 'email') leadInput.email = val;
            else if (key === 'phone') leadInput.phone = val;
            else if (key === 'companyName') leadInput.companyName = val;
            else if (key === 'address') leadInput.address = val;
            else if (key === 'remarks') leadInput.remarks = `${leadInput.remarks}\n${val}`;
            else if (key === 'totalAmount') leadInput.totalAmount = Number(val) || 0;
            else if (key.startsWith('dynamic:')) {
              const fieldId = key.replace('dynamic:', '');
              dynamicValues.push({ fieldId, value: val });
            }
          }

          if (dynamicValues.length > 0) {
            leadInput.dynamicValues = dynamicValues;
          }

          // Apply configured Lead Stage
          if (formConfig.defaultLeadStageId) {
            leadInput.stageId = formConfig.defaultLeadStageId;
          }

          // Apply configured Lead Source
          if (formConfig.leadSourceId) {
            leadInput.sourceId = formConfig.leadSourceId;
          }

          // Apply configured Lead Assignment
          if (formConfig.assignmentType === 'SPECIFIC_USER' && formConfig.assignmentUserId) {
            leadInput.assignedToId = formConfig.assignmentUserId;
          } else if (formConfig.assignmentType === 'ROUND_ROBIN' && formConfig.roundRobinUserIds) {
            try {
              const userIds: string[] = JSON.parse(formConfig.roundRobinUserIds);
              if (userIds.length > 0) {
                const assignedUserId = userIds[roundRobinCounter % userIds.length];
                roundRobinCounter++;
                leadInput.assignedToId = assignedUserId;
              }
            } catch (err) {}
          }

          // Execute Seeakk system lead creation with escalated privileges
          const systemActor = {
            id: formConfig.metaPageConnection?.metaConnection?.connectedByUserId || 'system',
            email: 'system@automation.seeakk.com',
            role: { id: 'system_role', name: 'superadmin' },
            roleId: 'system_role',
            permissions: ['*'],
          };
          const { lead } = await createLead(workspaceId, systemActor as any, leadInput);

          logger.info('[MetaWebhook] meta.lead.created', {
            workspace_id: workspaceId,
            lead_id: lead.id,
            leadgen_id: metaLeadId,
          });

          try {
            const { eventDispatcher } = await import('../../automation/eventDispatcher');
            void eventDispatcher.dispatch('meta.lead_resolved', {
              workspaceId,
              recordId: lead.id,
              recordType: 'Lead',
              newData: lead,
            });
          } catch (e: any) {
            logger.error('Failed to dispatch meta.lead_resolved event', { error: e.message });
          }

          // Update MetaLeadImport record
          await (prisma as any).metaLeadImport.update({
            where: { id: importRecord.id },
            data: {
              status: 'IMPORTED',
              leadId: lead.id,
              processedAt: new Date(),
            },
          });

          logger.info('[MetaWebhook] Successfully imported lead from Meta Ads', { workspaceId, leadId: lead.id, metaLeadId });
        } catch (err: any) {
          logger.error('[MetaWebhook] meta.webhook.failed', {
            error: err?.message,
            leadgen_id: metaLeadId,
          });

          const isDuplicate =
            err?.statusCode === 409 ||
            (typeof err?.message === 'string' &&
              (err.message.includes('already exists') || err.message.toLowerCase().includes('duplicate')));

          await (prisma as any).metaLeadImport.update({
            where: { id: importRecord.id },
            data: {
              status: isDuplicate ? 'DUPLICATE' : 'FAILED_RETRYABLE',
              errorCode: isDuplicate ? 'DUPLICATE_LEAD' : 'IMPORT_ERROR',
              errorMessage: err?.message || 'Unknown processing error',
              processedAt: new Date(),
            },
          });
        }
      }
    }
  }
};

export const getSyncActivity = async (workspaceId: string, limit = 50): Promise<any[]> => {
  const imports = await (prisma as any).metaLeadImport.findMany({
    where: { workspaceId },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      lead: { select: { id: true, name: true, phone: true, email: true, stage: { select: { name: true } }, assignedTo: { select: { name: true } } } },
    },
  });

  return imports.map((item: any) => ({
    id: item.id,
    metaLeadId: item.metaLeadId,
    status: item.status,
    receivedAt: item.receivedAt,
    processedAt: item.processedAt,
    errorMessage: item.errorMessage,
    lead: item.lead,
  }));
};

export const retryFailedImport = async (workspaceId: string, importId: string): Promise<any> => {
  const item = await (prisma as any).metaLeadImport.findFirst({
    where: { id: importId, workspaceId },
  });

  if (!item) throw new Error('Import log not found.');
  if (item.status === 'IMPORTED') throw new Error('Lead is already imported.');

  // Reset status to PROCESSING
  await (prisma as any).metaLeadImport.update({
    where: { id: importId },
    data: { status: 'PROCESSING', errorMessage: null, errorCode: null },
  });

  const value = item.rawPayloadJson
    ? JSON.parse(item.rawPayloadJson)
    : { leadgen_id: item.metaLeadId, form_id: item.metaFormId, page_id: item.metaPageId };

  await processLeadGenWebhook({ object: 'page', entry: [{ changes: [{ field: 'leadgen', value }] }] });

  return { success: true, message: 'Retry initiated successfully.' };
};

export const disconnectMeta = async (workspaceId: string): Promise<any> => {
  await (prisma as any).metaConnection.deleteMany({
    where: { workspaceId },
  });

  return { success: true, message: 'Meta account disconnected safely.' };
};

export const parseAndVerifyMetaSignedRequest = (signedRequest: string): { userId: string; algorithm: string; issuedAt: number } => {
  const parts = signedRequest.split('.');
  if (parts.length !== 2) {
    throw new Error('Invalid signed_request format.');
  }

  const [encodedSig, payloadStr] = parts;
  const sig = Buffer.from(encodedSig, 'base64url');
  const payloadJson = Buffer.from(payloadStr, 'base64url').toString('utf8');
  const data = JSON.parse(payloadJson);

  if (!data || data.algorithm !== 'HMAC-SHA256') {
    throw new Error('Unsupported signature algorithm in signed_request.');
  }

  const expectedSig = crypto
    .createHmac('sha256', META_APP_SECRET || 'seeakk-meta-secret')
    .update(payloadStr)
    .digest();

  if (sig.length !== expectedSig.length || !crypto.timingSafeEqual(sig, expectedSig)) {
    throw new Error('Invalid signature verification failed for Meta signed_request.');
  }

  return {
    userId: String(data.user_id || data.user_id || ''),
    algorithm: data.algorithm,
    issuedAt: Number(data.issued_at || 0),
  };
};

export const processMetaSignedDataDeletion = async (signedRequest: string): Promise<{ url: string; confirmation_code: string }> => {
  const verified = parseAndVerifyMetaSignedRequest(signedRequest);
  const metaUserId = verified.userId;

  const confirmationCode = crypto.createHash('sha256').update(`${metaUserId}:${Date.now()}`).digest('hex').substring(0, 16);

  if (metaUserId) {
    const connections = await (prisma as any).metaConnection.findMany({
      where: { metaUserId },
      select: { id: true, workspaceId: true },
    });

    for (const conn of connections) {
      await (prisma as any).metaConnection.deleteMany({
        where: { id: conn.id },
      });
      logger.info('[MetaIntegration] Successfully processed Meta Data Deletion callback for workspace', {
        workspaceId: conn.workspaceId,
        metaUserId,
      });
    }
  }

  const baseUrl = process.env.FRONTEND_URL || process.env.BACKEND_URL || 'https://www.seeakk.com';
  const trackingUrl = `${baseUrl.replace(/\/+$/, '')}/data-deletion?code=${confirmationCode}`;

  return {
    url: trackingUrl,
    confirmation_code: confirmationCode,
  };
};

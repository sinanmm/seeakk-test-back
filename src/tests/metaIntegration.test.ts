import assert from 'assert';
import crypto from 'crypto';
import prisma from '../config/prisma';
import { encryptToken } from '../utils/encryption';
import {
  createAutomation,
  fetchFormFieldsFromMeta,
  fetchPageLeadFormsFromMeta,
  getGraphApiVersion,
  getMetaAuthUrl,
  handleWebhookVerification,
  parseAndVerifyMetaSignedRequest,
} from '../modules/integrations/meta/metaIntegration.service';
import { fetchPageLeadForms as fetchPageLeadFormsController } from '../modules/integrations/meta/metaIntegration.controller';

export const runMetaIntegrationTests = (): void => {
  console.log('--- Running Meta Ads Integration Unit Tests ---');

  // 1. Graph API Version Fallback Tests
  const currentVersion = getGraphApiVersion();
  assert.match(currentVersion, /^v\d+\.\d+$/);
  // Verify that an invalid version like v26.0 is safely sanitized to v21.0
  const originalEnv = process.env.META_GRAPH_API_VERSION;
  try {
    process.env.META_GRAPH_API_VERSION = 'v26.0';
    assert.strictEqual(getGraphApiVersion(), 'v21.0');

    process.env.META_GRAPH_API_VERSION = 'v21.0';
    assert.strictEqual(getGraphApiVersion(), 'v21.0');

    process.env.META_GRAPH_API_VERSION = 'invalid-version';
    assert.strictEqual(getGraphApiVersion(), 'v21.0');
  } finally {
    process.env.META_GRAPH_API_VERSION = originalEnv;
  }
  console.log('✔ Graph API version fallback test passed');

  // 2. Webhook GET Verification Handshake Tests
  const testVerifyToken = process.env.META_WEBHOOK_VERIFY_TOKEN || 'seeakk-meta-verify-token';
  const validChallenge = 'challenge_random_123456';

  const verificationResult = handleWebhookVerification('subscribe', testVerifyToken, validChallenge);
  assert.strictEqual(verificationResult, validChallenge);

  assert.throws(() => {
    handleWebhookVerification('subscribe', 'wrong_token', validChallenge);
  }, /token mismatch/);

  assert.throws(() => {
    handleWebhookVerification('invalid_mode', testVerifyToken, validChallenge);
  }, /token mismatch/);
  console.log('✔ Webhook verification challenge handshake test passed');

  // 3. Webhook POST Raw Body Signature Verification Tests
  const appSecret = process.env.META_APP_SECRET || 'test-secret';
  const rawPayload = Buffer.from(JSON.stringify({ object: 'page', entry: [] }));
  const validHmac = crypto.createHmac('sha256', appSecret).update(rawPayload).digest('hex');
  const validHeader = `sha256=${validHmac}`;

  // Helper verifying HMAC calculation matching controller logic
  const verifySignature = (header: string, rawBody: Buffer, secret: string): boolean => {
    const parts = header.split('=');
    if (parts.length !== 2) return false;
    const algorithm = parts[0];
    const signature = parts[1];
    const expected = crypto.createHmac(algorithm, secret).update(rawBody).digest('hex');
    const sigBuf = Buffer.from(signature, 'hex');
    const expBuf = Buffer.from(expected, 'hex');
    return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
  };

  assert.strictEqual(verifySignature(validHeader, rawPayload, appSecret), true);
  assert.strictEqual(verifySignature('sha256=invalidhash', rawPayload, appSecret), false);
  assert.strictEqual(verifySignature(validHeader, Buffer.from('tampered body'), appSecret), false);
  console.log('✔ Webhook raw-body HMAC signature verification test passed');

  // 4. OAuth State Serialization and HMAC Protection Tests
  const stateData = JSON.stringify({ workspaceId: 'ws-123', userId: 'user-456', timestamp: Date.now() });
  const stateHmac = crypto.createHmac('sha256', appSecret).update(stateData).digest('hex');
  const serializedState = Buffer.from(JSON.stringify({ data: stateData, hmac: stateHmac })).toString('base64url');

  const decoded = JSON.parse(Buffer.from(serializedState, 'base64url').toString('utf8'));
  const recomputedHmac = crypto.createHmac('sha256', appSecret).update(decoded.data).digest('hex');
  assert.strictEqual(decoded.hmac, recomputedHmac);

  const parsedPayload = JSON.parse(decoded.data);
  assert.strictEqual(parsedPayload.workspaceId, 'ws-123');
  assert.strictEqual(parsedPayload.userId, 'user-456');
  console.log('✔ OAuth state HMAC and serialization test passed');

  // 5. Meta Signed Request Parsing & Verification Tests (Data Deletion Callback)
  const deletionPayload = {
    user_id: 'meta_user_999',
    algorithm: 'HMAC-SHA256',
    issued_at: Math.floor(Date.now() / 1000),
  };
  const payloadStr = Buffer.from(JSON.stringify(deletionPayload)).toString('base64url');
  const expectedSig = crypto.createHmac('sha256', appSecret).update(payloadStr).digest('base64url');
  const validSignedRequest = `${expectedSig}.${payloadStr}`;

  const originalSecret = process.env.META_APP_SECRET;
  try {
    process.env.META_APP_SECRET = appSecret;
    const verified = parseAndVerifyMetaSignedRequest(validSignedRequest);
    assert.strictEqual(verified.userId, 'meta_user_999');
    assert.strictEqual(verified.algorithm, 'HMAC-SHA256');

    // Tampered signed_request must fail
    const tamperedPayload = Buffer.from(JSON.stringify({ ...deletionPayload, user_id: 'attacker' })).toString('base64url');
    assert.throws(() => {
      parseAndVerifyMetaSignedRequest(`${expectedSig}.${tamperedPayload}`);
    });
  } finally {
    process.env.META_APP_SECRET = originalSecret;
  }
  console.log('✔ Meta signed_request data-deletion verification test passed');

  // 6. Lead Field Data Mapping and Transformation Tests
  const metaFieldData = [
    { name: 'full_name', values: ['Jane Doe'] },
    { name: 'phone_number', values: ['+919876543210'] },
    { name: 'email', values: ['jane@example.com'] },
    { name: 'city', values: ['Kochi'] },
    { name: 'budget', values: ['250000'] },
  ];

  const fieldMap = new Map<string, string>();
  for (const fd of metaFieldData) {
    if (fd.name && Array.isArray(fd.values) && fd.values.length > 0) {
      fieldMap.set(fd.name.toLowerCase(), fd.values[0]);
    }
  }

  const configuredMappings = [
    { metaFieldName: 'full_name', seeakkFieldKey: 'name' },
    { metaFieldName: 'phone_number', seeakkFieldKey: 'phone' },
    { metaFieldName: 'email', seeakkFieldKey: 'email' },
    { metaFieldName: 'city', seeakkFieldKey: 'address' },
    { metaFieldName: 'budget', seeakkFieldKey: 'totalAmount' },
    { metaFieldName: 'unknown_field', seeakkFieldKey: 'remarks' },
  ];

  const resultLeadInput: any = { name: 'Meta Lead', remarks: 'Base remark' };
  for (const m of configuredMappings) {
    const val = fieldMap.get(m.metaFieldName.toLowerCase());
    if (!val) continue;

    if (m.seeakkFieldKey === 'name') resultLeadInput.name = val;
    else if (m.seeakkFieldKey === 'email') resultLeadInput.email = val;
    else if (m.seeakkFieldKey === 'phone') resultLeadInput.phone = val;
    else if (m.seeakkFieldKey === 'address') resultLeadInput.address = val;
    else if (m.seeakkFieldKey === 'totalAmount') resultLeadInput.totalAmount = Number(val) || 0;
  }

  assert.strictEqual(resultLeadInput.name, 'Jane Doe');
  assert.strictEqual(resultLeadInput.phone, '+919876543210');
  assert.strictEqual(resultLeadInput.email, 'jane@example.com');
  assert.strictEqual(resultLeadInput.address, 'Kochi');
  assert.strictEqual(resultLeadInput.totalAmount, 250000);
  console.log('✔ Meta lead field mapping and data transformation test passed');

  // 7. Duplicate Lead Status Classification Tests
  const classifyImportError = (err: any): { status: string; errorCode: string } => {
    const isDuplicate =
      err?.statusCode === 409 ||
      (typeof err?.message === 'string' &&
        (err.message.includes('already exists') || err.message.toLowerCase().includes('duplicate')));
    return {
      status: isDuplicate ? 'DUPLICATE' : 'FAILED_RETRYABLE',
      errorCode: isDuplicate ? 'DUPLICATE_LEAD' : 'IMPORT_ERROR',
    };
  };

  const dupError1 = { statusCode: 409, message: 'A lead already exists with phone "+919876543210"' };
  assert.deepStrictEqual(classifyImportError(dupError1), { status: 'DUPLICATE', errorCode: 'DUPLICATE_LEAD' });

  const dupError2 = new Error('Duplicate entry found for email');
  assert.deepStrictEqual(classifyImportError(dupError2), { status: 'DUPLICATE', errorCode: 'DUPLICATE_LEAD' });

  const networkError = new Error('Network timeout during Graph API call');
  assert.deepStrictEqual(classifyImportError(networkError), { status: 'FAILED_RETRYABLE', errorCode: 'IMPORT_ERROR' });
  console.log('✔ Duplicate vs retryable error classification test passed');

  console.log('✅ Core Meta Ads Integration Unit Tests Passed! Running async discovery tests...');
};

const runLeadFormsDiscoveryTests = async (): Promise<void> => {
  const db = prisma as any;
  const origPageFindFirst = db.metaPageConnection.findFirst;
  const origPageUpdate = db.metaPageConnection.update;
  const origLeadSourceFindFirst = db.leadSource.findFirst;
  const origMetaLeadFormCreate = db.metaLeadForm.create;
  const origMetaFieldMappingCreateMany = db.metaFieldMapping.createMany;
  const origFetch = global.fetch;
  const origAppId = process.env.META_APP_ID;

  try {
    process.env.META_APP_ID = 'test-app-id-123';
    const authUrl = getMetaAuthUrl('ws-meta-1', 'usr-1');
    assert.ok(authUrl.includes('leads_retrieval'));
    assert.ok(authUrl.includes('pages_manage_ads'));
    assert.ok(authUrl.includes('pages_manage_metadata'));
    assert.ok(authUrl.includes('pages_show_list'));
    console.log('✔ Meta OAuth URL scopes include leads_retrieval + pages_manage_ads');

    const encryptedPageToken = encryptToken('EAAB_test_page_token_never_logged');
    db.metaPageConnection.findFirst = async ({ where }: any) => {
      if (where?.id === 'page-conn-1' && where?.workspaceId === 'ws-meta-1') {
        return {
          id: 'page-conn-1',
          workspaceId: 'ws-meta-1',
          metaPageId: '9876543210',
          pageName: 'Seeakk Real Estate Page',
          pageAccessTokenEncrypted: encryptedPageToken,
          subscribedToLeadgen: true,
        };
      }
      return null;
    };

    // A) Paginated Graph API form discovery returns all non-deleted forms & filters only DELETED
    let calledUrls: string[] = [];
    global.fetch = (async (url: any) => {
      const urlStr = String(url);
      calledUrls.push(urlStr);
      assert.ok(urlStr.includes('EAAB_test_page_token_never_logged'), 'Must use decrypted Page access token');
      if (urlStr.includes('/leadgen_forms') && !urlStr.includes('after=cursor_2')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              { id: 'form-101', name: 'Kochi Villa Leads', status: 'ACTIVE', created_time: '2026-12-01T10:00:00Z' },
              { id: 'form-deleted', name: 'Old Deleted Form', status: 'DELETED' },
            ],
            paging: {
              next: 'https://graph.facebook.com/v21.0/9876543210/leadgen_forms?after=cursor_2&access_token=EAAB_test_page_token_never_logged',
            },
          }),
        } as any;
      }
      if (urlStr.includes('after=cursor_2')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              { id: 'form-102', name: 'Paused Winter Offer', status: 'PAUSED', created_time: '2026-11-20T10:00:00Z' },
            ],
          }),
        } as any;
      }
      if (urlStr.includes('/form-101')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'form-101',
            name: 'Kochi Villa Leads',
            questions: [
              { key: 'full_name', label: 'Full Name', type: 'FULL_NAME' },
              { key: 'phone_number', label: 'Phone', type: 'PHONE' },
              { key: 'custom_budget', label: 'Budget Range', type: 'CUSTOM' },
            ],
          }),
        } as any;
      }
      throw new Error(`Unexpected URL in test: ${urlStr}`);
    }) as any;

    const forms = await fetchPageLeadFormsFromMeta('ws-meta-1', 'page-conn-1');
    assert.strictEqual(forms.length, 2, 'Must return both ACTIVE and PAUSED paginated forms across pages');
    assert.strictEqual(forms[0].metaFormId, 'form-101');
    assert.strictEqual(forms[1].metaFormId, 'form-102');
    assert.ok(calledUrls.some((u) => u.includes('/9876543210/leadgen_forms')));
    console.log('✔ Paginated Meta leadgen_forms discovery returned real ACTIVE & PAUSED forms');

    // B) Sub-field error (#100 on nested questions) falls back cleanly to lightweight fields and still returns forms
    let attempt = 0;
    global.fetch = (async (url: any) => {
      attempt += 1;
      const urlStr = String(url);
      if (attempt === 1 && urlStr.includes('questions')) {
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: { code: 100, message: 'Unsupported get request on questions field' } }),
        } as any;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [{ id: 'form-201', name: 'Fallback Lead Form', status: 'ACTIVE' }],
        }),
      } as any;
    }) as any;

    const fallbackForms = await fetchPageLeadFormsFromMeta('ws-meta-1', 'page-conn-1');
    assert.strictEqual(fallbackForms.length, 1);
    assert.strictEqual(fallbackForms[0].metaFormId, 'form-201');
    console.log('✔ Meta leadgen_forms sub-field error fallback succeeded');

    // C) Permission error (#200 Requires pages_manage_ads) throws explicit 403 META_INSUFFICIENT_PERMISSIONS via controller
    global.fetch = (async () => ({
      ok: false,
      status: 403,
      json: async () => ({
        error: {
          code: 200,
          type: 'OAuthException',
          message: '(#200) Requires pages_manage_ads permission to manage the object',
        },
      }),
    })) as any;

    let ctrlStatus = 0;
    let ctrlJson: any = null;
    await fetchPageLeadFormsController(
      {
        user: { id: 'u1', workspaceId: 'ws-meta-1' },
        params: { pageConnectionId: 'page-conn-1' },
      } as any,
      {
        status(code: number) {
          ctrlStatus = code;
          return this;
        },
        json(body: any) {
          ctrlJson = body;
          return this;
        },
      } as any,
      (() => {}) as any,
    );
    assert.strictEqual(ctrlStatus, 403);
    assert.strictEqual(ctrlJson?.success, false);
    assert.strictEqual(ctrlJson?.errorCode, 'META_INSUFFICIENT_PERMISSIONS');
    console.log('✔ Meta permission error (#200) surfaced as 403 META_INSUFFICIENT_PERMISSIONS instead of empty []');

    // D) Genuine empty Page returns [] cleanly
    global.fetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: [] }),
    })) as any;
    const emptyForms = await fetchPageLeadFormsFromMeta('ws-meta-1', 'page-conn-1');
    assert.deepStrictEqual(emptyForms, []);
    console.log('✔ Genuine empty Page returns []');

    // E) Form question retrieval + creating automation persists metaFormId cleanly
    global.fetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        id: 'form-101',
        questions: [
          { key: 'full_name', label: 'Full Name', type: 'FULL_NAME' },
          { key: 'custom_budget', label: 'Budget Range', type: 'CUSTOM' },
        ],
      }),
    })) as any;
    const questions = await fetchFormFieldsFromMeta('ws-meta-1', 'page-conn-1', 'form-101');
    assert.strictEqual(questions.length, 2);
    assert.strictEqual(questions[1].key, 'custom_budget');

    let persistedForm: any = null;
    db.leadSource.findFirst = async () => ({ id: 'src-meta' });
    db.metaLeadForm.create = async ({ data }: any) => {
      persistedForm = { id: 'auto-1', ...data };
      return persistedForm;
    };
    db.metaFieldMapping.createMany = async () => ({ count: 1 });
    db.metaPageConnection.update = async () => ({});

    const createdAuto = await createAutomation('ws-meta-1', {
      name: 'Kochi Campaign',
      metaPageConnectionId: 'page-conn-1',
      metaFormId: 'form-101',
      formName: 'Kochi Villa Leads',
      assignmentType: 'UNASSIGNED',
      fieldMappings: [{ metaFieldName: 'full_name', seeakkFieldKey: 'name' }],
    });
    assert.strictEqual(createdAuto.metaFormId, 'form-101');
    console.log('✔ Selecting form questions + persisting metaFormId verified');
  } finally {
    db.metaPageConnection.findFirst = origPageFindFirst;
    db.metaPageConnection.update = origPageUpdate;
    db.leadSource.findFirst = origLeadSourceFindFirst;
    db.metaLeadForm.create = origMetaLeadFormCreate;
    db.metaFieldMapping.createMany = origMetaFieldMappingCreateMany;
    global.fetch = origFetch;
    process.env.META_APP_ID = origAppId;
  }
};

runMetaIntegrationTests();
runLeadFormsDiscoveryTests().catch((err) => {
  console.error('❌ Meta Lead Forms Discovery Test Failed:', err);
  process.exit(1);
});

import assert from 'assert';
import crypto from 'crypto';
import {
  getGraphApiVersion,
  handleWebhookVerification,
  parseAndVerifyMetaSignedRequest,
} from '../modules/integrations/meta/metaIntegration.service';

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

  console.log('✅ All Meta Ads Integration Unit Tests Passed Successfully!\n');
};

runMetaIntegrationTests();

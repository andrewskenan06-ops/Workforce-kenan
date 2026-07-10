// Integration registry — known integration types + their field schemas.
//
// Add a new integration here to make it appear in the UI with a typed form.
// Fields marked `secret: true` are stored encrypted; others go into non_secret_config.

export type FieldType = 'text' | 'password' | 'textarea' | 'number' | 'url' | 'email';

export interface IntegrationField {
  name: string;
  label: string;
  type: FieldType;
  secret: boolean;               // true = stored in encrypted_config; false = non_secret_config
  required?: boolean;
  placeholder?: string;
  help?: string;
}

export interface IntegrationType {
  key: string;
  label: string;
  category: 'banking' | 'email' | 'sms' | 'storage' | 'llm' | 'erp' | 'accounting' | 'payments' | 'custom';
  description: string;
  docsUrl?: string;
  fields: IntegrationField[];
}

export const INTEGRATIONS: IntegrationType[] = [
  // Banking
  {
    key: 'mercury',
    label: 'Mercury',
    category: 'banking',
    description: 'Mercury bank API for ACH payments, balance checks, and transaction sync.',
    docsUrl: 'https://docs.mercury.com/',
    fields: [
      { name: 'api_token', label: 'API Token', type: 'password', secret: true, required: true, placeholder: 'secret-token...' },
      { name: 'account_id', label: 'Primary Account ID', type: 'text', secret: false, placeholder: 'acc_...' },
      { name: 'account_nickname', label: 'Account nickname (display only)', type: 'text', secret: false, placeholder: 'Operating Checking' },
    ],
  },
  {
    key: 'south_state',
    label: 'South State Bank',
    category: 'banking',
    description: 'South State Bank connection details (credentials stored securely for reference).',
    fields: [
      { name: 'account_number_last4', label: 'Account number (last 4)', type: 'text', secret: false, placeholder: '1234' },
      { name: 'routing_number', label: 'Routing number', type: 'text', secret: false },
      { name: 'portal_username', label: 'Portal username', type: 'text', secret: true },
      { name: 'portal_password', label: 'Portal password', type: 'password', secret: true },
    ],
  },

  // Email
  {
    key: 'resend',
    label: 'Resend',
    category: 'email',
    description: 'Transactional email via Resend.',
    docsUrl: 'https://resend.com/docs',
    fields: [
      { name: 'api_key', label: 'API Key', type: 'password', secret: true, required: true, placeholder: 're_...' },
      { name: 'from_address', label: 'Default from address', type: 'email', secret: false, placeholder: 'hello@example.com' },
      { name: 'reply_to', label: 'Reply-to', type: 'email', secret: false },
    ],
  },
  {
    key: 'sendgrid',
    label: 'SendGrid',
    category: 'email',
    description: 'Transactional email via SendGrid.',
    fields: [
      { name: 'api_key', label: 'API Key', type: 'password', secret: true, required: true },
      { name: 'from_address', label: 'Default from address', type: 'email', secret: false },
    ],
  },
  {
    key: 'klaviyo',
    label: 'Klaviyo',
    category: 'email',
    description: 'Klaviyo marketing / cart abandonment.',
    fields: [
      { name: 'api_key', label: 'Private API Key', type: 'password', secret: true, required: true },
      { name: 'public_key', label: 'Public API Key', type: 'text', secret: false },
    ],
  },

  // SMS
  {
    key: 'twilio',
    label: 'Twilio',
    category: 'sms',
    description: 'SMS via Twilio.',
    fields: [
      { name: 'account_sid', label: 'Account SID', type: 'text', secret: true, required: true, placeholder: 'AC...' },
      { name: 'auth_token', label: 'Auth Token', type: 'password', secret: true, required: true },
      { name: 'from_number', label: 'From number', type: 'text', secret: false, placeholder: '+15551234567' },
    ],
  },

  // Storage
  {
    key: 'vercel_blob',
    label: 'Vercel Blob',
    category: 'storage',
    description: 'Vercel Blob for file uploads.',
    fields: [
      { name: 'read_write_token', label: 'Read/Write Token', type: 'password', secret: true, required: true, placeholder: 'vercel_blob_...' },
    ],
  },
  {
    key: 'dropbox',
    label: 'Dropbox',
    category: 'storage',
    description: 'Dropbox OAuth for document storage.',
    fields: [
      { name: 'access_token', label: 'Access Token', type: 'password', secret: true, required: true },
      { name: 'refresh_token', label: 'Refresh Token', type: 'password', secret: true },
      { name: 'root_folder', label: 'Root folder path', type: 'text', secret: false, placeholder: '/Documents' },
    ],
  },
  {
    key: 's3',
    label: 'AWS S3',
    category: 'storage',
    description: 'AWS S3 bucket for file storage.',
    fields: [
      { name: 'access_key_id', label: 'Access Key ID', type: 'password', secret: true, required: true },
      { name: 'secret_access_key', label: 'Secret Access Key', type: 'password', secret: true, required: true },
      { name: 'bucket', label: 'Bucket name', type: 'text', secret: false, required: true },
      { name: 'region', label: 'Region', type: 'text', secret: false, placeholder: 'us-east-1', required: true },
    ],
  },

  // LLM
  {
    key: 'anthropic',
    label: 'Anthropic (Claude)',
    category: 'llm',
    description: 'Anthropic API for Claude models.',
    fields: [
      { name: 'api_key', label: 'API Key', type: 'password', secret: true, required: true, placeholder: 'sk-ant-...' },
      { name: 'default_model', label: 'Default model', type: 'text', secret: false, placeholder: 'claude-opus-4-7' },
    ],
  },
  {
    key: 'openai',
    label: 'OpenAI',
    category: 'llm',
    description: 'OpenAI API (GPT, Whisper, embeddings).',
    fields: [
      { name: 'api_key', label: 'API Key', type: 'password', secret: true, required: true, placeholder: 'sk-...' },
      { name: 'organization_id', label: 'Organization ID', type: 'text', secret: false },
      { name: 'default_model', label: 'Default model', type: 'text', secret: false, placeholder: 'gpt-4o' },
    ],
  },

  // ERP / Accounting
  {
    key: 'netsuite',
    label: 'NetSuite',
    category: 'erp',
    description: 'NetSuite SuiteTalk / RESTlets (TBA auth).',
    fields: [
      { name: 'account_id', label: 'Account ID', type: 'text', secret: false, required: true, placeholder: '1234567_SB1' },
      { name: 'restlet_url', label: 'RESTlet URL', type: 'url', secret: false, required: true, placeholder: 'https://1234567-sb1.restlets.api.netsuite.com/...' },
      { name: 'consumer_key', label: 'Consumer Key', type: 'password', secret: true, required: true },
      { name: 'consumer_secret', label: 'Consumer Secret', type: 'password', secret: true, required: true },
      { name: 'token_id', label: 'Token ID', type: 'password', secret: true, required: true },
      { name: 'token_secret', label: 'Token Secret', type: 'password', secret: true, required: true },
    ],
  },
  {
    key: 'quickbooks',
    label: 'QuickBooks Online',
    category: 'accounting',
    description: 'QuickBooks Online OAuth.',
    fields: [
      { name: 'realm_id', label: 'Realm ID', type: 'text', secret: false, required: true },
      { name: 'access_token', label: 'Access Token', type: 'password', secret: true, required: true },
      { name: 'refresh_token', label: 'Refresh Token', type: 'password', secret: true, required: true },
      { name: 'token_expires_at', label: 'Token expires at (ISO)', type: 'text', secret: false },
    ],
  },

  // Payments
  {
    key: 'stripe',
    label: 'Stripe',
    category: 'payments',
    description: 'Stripe payments + subscriptions.',
    fields: [
      { name: 'secret_key', label: 'Secret Key', type: 'password', secret: true, required: true, placeholder: 'sk_...' },
      { name: 'publishable_key', label: 'Publishable Key', type: 'text', secret: false, placeholder: 'pk_...' },
      { name: 'webhook_secret', label: 'Webhook Signing Secret', type: 'password', secret: true },
    ],
  },

  // Custom / generic
  {
    key: 'outbound_webhook',
    label: 'Outbound Webhook',
    category: 'custom',
    description: 'Send payroll, employee, PTO, and timesheet data to your own system via an HTTP webhook — works with any ERP, spreadsheet backend, Zapier/Make, or custom receiver.',
    fields: [
      { name: 'webhook_url', label: 'Webhook URL', type: 'url', secret: false, required: true, placeholder: 'https://yourapp.example.com/webhooks/workforce' },
      { name: 'signing_secret', label: 'Signing secret (for HMAC verification)', type: 'password', secret: true, required: true },
    ],
  },
  {
    key: 'custom',
    label: 'Custom key/value',
    category: 'custom',
    description: 'Generic bag of secrets for anything that doesn\'t have a dedicated type yet.',
    fields: [
      { name: 'key_1', label: 'Key 1', type: 'text', secret: false },
      { name: 'value_1', label: 'Value 1', type: 'password', secret: true },
      { name: 'key_2', label: 'Key 2', type: 'text', secret: false },
      { name: 'value_2', label: 'Value 2', type: 'password', secret: true },
      { name: 'key_3', label: 'Key 3', type: 'text', secret: false },
      { name: 'value_3', label: 'Value 3', type: 'password', secret: true },
      { name: 'notes', label: 'Notes', type: 'textarea', secret: false },
    ],
  },
];

export function getIntegrationType(key: string): IntegrationType | undefined {
  return INTEGRATIONS.find(i => i.key === key);
}

/** Redact any field value: show last 4 chars for strings > 4 chars, else ••••. */
export function redact(value: unknown): string {
  if (typeof value !== 'string' || !value) return '—';
  if (value.length <= 4) return '••••';
  return `••••${value.slice(-4)}`;
}

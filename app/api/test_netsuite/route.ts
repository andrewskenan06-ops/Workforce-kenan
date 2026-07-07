import { NextResponse } from 'next/server';
import crypto from 'crypto';

const ACCOUNT_ID = process.env.NETSUITE_ACCOUNT_ID!;
const CONSUMER_KEY = process.env.NETSUITE_CONSUMER_KEY!;
const CONSUMER_SECRET = process.env.NETSUITE_CONSUMER_SECRET!;
const TOKEN_ID = process.env.NETSUITE_TOKEN_ID!;
const TOKEN_SECRET = process.env.NETSUITE_TOKEN_SECRET!;
const RESTLET_URL = process.env.NETSUITE_CAO_RESTLET_URL!;

function generateOAuthHeader(method: string, url: string): string {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = crypto.randomBytes(16).toString('hex');
  
  const params: Record<string, string> = {
    oauth_consumer_key: CONSUMER_KEY,
    oauth_token: TOKEN_ID,
    oauth_signature_method: 'HMAC-SHA256',
    oauth_timestamp: timestamp,
    oauth_nonce: nonce,
    oauth_version: '1.0',
  };

  // Parse URL params
  const urlObj = new URL(url);
  urlObj.searchParams.forEach((value, key) => {
    params[key] = value;
  });

  // Create signature base string
  const sortedParams = Object.keys(params)
    .sort()
    .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
    .join('&');

  const baseString = [
    method.toUpperCase(),
    encodeURIComponent(urlObj.origin + urlObj.pathname),
    encodeURIComponent(sortedParams),
  ].join('&');

  // Create signature
  const signingKey = `${encodeURIComponent(CONSUMER_SECRET)}&${encodeURIComponent(TOKEN_SECRET)}`;
  const signature = crypto
    .createHmac('sha256', signingKey)
    .update(baseString)
    .digest('base64');

  params['oauth_signature'] = signature;

  // Build header
  const headerParams = Object.keys(params)
    .filter(key => key.startsWith('oauth_'))
    .sort()
    .map(key => `${key}="${encodeURIComponent(params[key])}"`)
    .join(', ');

  return `OAuth realm="${ACCOUNT_ID}", ${headerParams}`;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || 'list';
  const since = searchParams.get('since') || '';

  let url = `${RESTLET_URL}&action=${action}`;
  if (since) {
    url += `&since=${since}`;
  }

  try {
    const authHeader = generateOAuthHeader('GET', url);

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Authorization': authHeader,
        'Content-Type': 'application/json',
      },
    });

    const data = await response.json();
    
    return NextResponse.json({
      success: true,
      status: response.status,
      data
    });

  } catch (error: any) {
    return NextResponse.json({
      success: false,
      error: error.message
    }, { status: 500 });
  }
}
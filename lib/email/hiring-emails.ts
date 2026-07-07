import { Resend } from 'resend';

let resendClient: Resend | null = null;

function getResend(): Resend | null {
  if (!process.env.RESEND_API_KEY) return null;
  if (!resendClient) resendClient = new Resend(process.env.RESEND_API_KEY);
  return resendClient;
}

const FROM_EMAIL = process.env.FROM_EMAIL || 'orders@mail.cumminls.com';
const BASE_URL = process.env.NEXTAUTH_URL || 'https://www.cumminlandscapesupply.com';

function emailWrapper(content: string): string {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: #023F62; padding: 20px; text-align: center;">
        <img src="${BASE_URL}/images/logo-color.png" alt="Cummin Landscape Supply" width="180" style="display: block; margin: 0 auto 8px; background: white; padding: 10px 20px; border-radius: 8px;" />
        <p style="color: white; margin: 0; font-size: 13px; letter-spacing: 1px; text-transform: uppercase;">Landscape Supply</p>
      </div>
      <div style="padding: 40px 20px;">
        ${content}
      </div>
      <div style="background: #f5f5f5; padding: 20px; text-align: center; font-size: 12px; color: #666;">
        <p style="margin: 0;">Cummin Landscape Supply | 4180 Moreland Avenue, Conley, GA 30288</p>
        <p style="margin: 5px 0 0 0;">404-221-9285</p>
      </div>
    </div>
  `;
}

function greenButton(text: string, url: string): string {
  return `
    <div style="text-align: center; margin: 30px 0;">
      <a href="${url}" style="background: #00ce7c; color: white; padding: 14px 32px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px; display: inline-block;">
        ${text}
      </a>
    </div>
  `;
}

async function sendEmail(to: string, subject: string, html: string) {
  const resend = getResend();
  if (!resend) {
    console.log(`[Hiring Email] Not configured. Subject: "${subject}" To: ${to}`);
    return { success: true };
  }
  try {
    const { data, error } = await resend.emails.send({
      from: `Cummin Landscape Supply <${FROM_EMAIL}>`,
      to,
      subject,
      html,
    });
    if (error) {
      console.error('Failed to send hiring email:', error);
      return { success: false, error };
    }
    return { success: true, id: data?.id };
  } catch (error) {
    console.error('Failed to send hiring email:', error);
    return { success: false, error };
  }
}

// ============ APPLICATION EMAILS ============

export async function sendApplicationConfirmation(email: string, firstName: string, jobTitle: string, token: string) {
  const statusUrl = `${BASE_URL}/hiring/status/${token}`;
  return sendEmail(email, `Application Received - ${jobTitle}`, emailWrapper(`
    <h2 style="color: #023F62;">Thank You, ${firstName}!</h2>
    <p style="font-size: 16px; line-height: 1.6; color: #333;">
      We've received your application for <strong>${jobTitle}</strong> at Cummin Landscape Supply.
    </p>
    <p style="font-size: 16px; line-height: 1.6; color: #333;">
      Our team will review your application and get back to you soon. You can check your application status at any time using the link below.
    </p>
    ${greenButton('Check Application Status', statusUrl)}
    <p style="font-size: 14px; color: #666;">
      If you have any questions, call us at 404-221-9285.
    </p>
  `));
}

export async function sendApplicationStatusUpdate(email: string, firstName: string, jobTitle: string, status: string, token: string) {
  const statusUrl = `${BASE_URL}/hiring/status/${token}`;
  const statusMessages: Record<string, string> = {
    reviewing: 'Your application is currently under review by our hiring team.',
    interview: 'We\'d like to schedule an interview with you! Someone from our team will reach out shortly to coordinate a time.',
    rejected: 'After careful consideration, we\'ve decided to move forward with other candidates at this time. We appreciate your interest and encourage you to apply again in the future.',
  };

  const message = statusMessages[status] || `Your application status has been updated to: ${status}`;
  const subject = status === 'interview' ? `Interview Request - ${jobTitle}` : `Application Update - ${jobTitle}`;

  return sendEmail(email, subject, emailWrapper(`
    <h2 style="color: #023F62;">Hi ${firstName},</h2>
    <p style="font-size: 16px; line-height: 1.6; color: #333;">${message}</p>
    ${greenButton('View Application Status', statusUrl)}
    <p style="font-size: 14px; color: #666;">
      If you have any questions, call us at 404-221-9285.
    </p>
  `));
}

// ============ NEW APPLICATION ADMIN NOTIFICATION ============

export async function sendNewApplicationNotification(adminEmail: string, applicantName: string, jobTitle: string, applicationId: number) {
  const reviewUrl = `${BASE_URL}/admin/hiring/applications?id=${applicationId}`;
  return sendEmail(adminEmail, `New Application: ${applicantName} - ${jobTitle}`, emailWrapper(`
    <h2 style="color: #023F62;">New Job Application</h2>
    <p style="font-size: 16px; line-height: 1.6; color: #333;">
      <strong>${applicantName}</strong> has applied for <strong>${jobTitle}</strong>.
    </p>
    ${greenButton('Review Application', reviewUrl)}
  `));
}

// ============ OFFER LETTER EMAILS ============

export async function sendOfferLetterEmail(email: string, firstName: string, positionTitle: string, token: string) {
  const offerUrl = `${BASE_URL}/hiring/offer/${token}`;
  return sendEmail(email, `Job Offer - ${positionTitle} at Cummin Landscape Supply`, emailWrapper(`
    <h2 style="color: #023F62;">Congratulations, ${firstName}!</h2>
    <p style="font-size: 16px; line-height: 1.6; color: #333;">
      We're pleased to offer you the position of <strong>${positionTitle}</strong> at Cummin Landscape Supply.
    </p>
    <p style="font-size: 16px; line-height: 1.6; color: #333;">
      Please review the offer details and sign using the link below.
    </p>
    ${greenButton('Review & Accept Offer', offerUrl)}
    <p style="font-size: 14px; color: #666;">
      If you have any questions about the offer, please call us at 404-221-9285.
    </p>
  `));
}

// ============ NEW HIRE DOCUMENT EMAILS ============

export async function sendDocumentsReadyEmail(email: string, firstName: string, positionTitle: string, documentsUrl: string) {
  return sendEmail(email, `New Hire Documents Ready - Cummin Landscape Supply`, emailWrapper(`
    <h2 style="color: #023F62;">Welcome to the Team, ${firstName}!</h2>
    <p style="font-size: 16px; line-height: 1.6; color: #333;">
      Congratulations on accepting the <strong>${positionTitle}</strong> position. Before your first day, please complete the following new hire documents:
    </p>
    <ul style="font-size: 16px; line-height: 1.8; color: #333;">
      <li>Employment Eligibility (I-9)</li>
      <li>Federal W-4 Tax Withholding</li>
      <li>Georgia G-4 Withholding</li>
      <li>Direct Deposit Form</li>
      <li>Background Check Authorization</li>
    </ul>
    <p style="font-size: 16px; line-height: 1.6; color: #333;">
      All forms can be completed and signed digitally using the link below.
    </p>
    ${greenButton('Complete Documents', documentsUrl)}
    <p style="font-size: 14px; color: #666;">
      Please complete all documents as soon as possible. If you have any questions, call us at 404-221-9285.
    </p>
  `));
}

export async function sendCredentialsEmail(email: string, firstName: string, credentials: Record<string, string>) {
  const sections: Record<string, string[]> = {};
  const labels: Record<string, string> = {
    employee_name: 'Name', position: 'Position', start_date: 'Start Date',
    company_email: 'Email', email_password: 'Temporary Password', teams_notes: 'Teams Notes',
    netsuite_url: 'URL', netsuite_email: 'Login Email', netsuite_password: 'Temporary Password', netsuite_role: 'Role',
    workforce_url: 'URL', workforce_username: 'Username', workforce_password: 'Temporary Password',
    contivio_extension: 'Extension', contivio_username: 'Username', contivio_password: 'Password',
    additional_systems: 'Other Systems', wifi_password: 'WiFi Password', manager_notes: 'Notes',
  };
  const sectionMap: Record<string, string> = {
    company_email: 'Email & Microsoft Teams', email_password: 'Email & Microsoft Teams', teams_notes: 'Email & Microsoft Teams',
    netsuite_url: 'NetSuite', netsuite_email: 'NetSuite', netsuite_password: 'NetSuite', netsuite_role: 'NetSuite',
    workforce_url: 'Workforce Management', workforce_username: 'Workforce Management', workforce_password: 'Workforce Management',
    contivio_extension: 'Contivio Phone System', contivio_username: 'Contivio Phone System', contivio_password: 'Contivio Phone System',
    additional_systems: 'Additional', wifi_password: 'Additional', manager_notes: 'Additional',
  };

  // Build HTML rows grouped by section
  for (const [key, value] of Object.entries(credentials)) {
    if (!value || key === 'employee_name' || key === 'position' || key === 'start_date') continue;
    const section = sectionMap[key] || 'Other';
    if (!sections[section]) sections[section] = [];
    sections[section].push(`<tr><td style="padding:6px 12px;color:#666;font-size:14px;">${labels[key] || key}</td><td style="padding:6px 12px;font-size:14px;font-weight:bold;font-family:monospace;background:#f8f9fa;">${value}</td></tr>`);
  }

  let credentialsHtml = '';
  for (const [section, rows] of Object.entries(sections)) {
    credentialsHtml += `
      <h3 style="color:#023F62;margin:20px 0 8px;font-size:16px;border-bottom:1px solid #e5e7eb;padding-bottom:6px;">${section}</h3>
      <table style="width:100%;border-collapse:collapse;">${rows.join('')}</table>
    `;
  }

  return sendEmail(email, `Your System Access Credentials - Cummin Landscape Supply`, emailWrapper(`
    <h2 style="color: #023F62;">Welcome, ${firstName}!</h2>
    <p style="font-size: 16px; line-height: 1.6; color: #333;">
      Here are your login credentials for Cummin Landscape Supply systems. Please save this information securely and <strong>change your passwords upon first login</strong>.
    </p>
    ${credentialsHtml}
    <div style="background:#fef3c7;border:1px solid #f59e0b;border-radius:8px;padding:12px;margin:20px 0;">
      <p style="font-size:13px;color:#92400e;margin:0;"><strong>Security Reminder:</strong> This information is confidential. Do not share your credentials with anyone. If you suspect your account has been compromised, contact IT immediately.</p>
    </div>
    <p style="font-size: 14px; color: #666;">
      If you need help logging in, call us at 404-221-9285.
    </p>
  `));
}

// ============ DOCUMENT PACKET (PDF + attachments) ============

export async function sendHiringDocumentsPacketEmail(
  to: string,
  applicantName: string,
  positionTitle: string,
  pdfBytes: Uint8Array,
  extraAttachments: Array<{ filename: string; content: Buffer }> = [],
  customMessage?: string,
) {
  const resend = getResend();
  if (!resend) {
    console.log(`[Hiring Email] Not configured. Would send packet for ${applicantName} to ${to}`);
    return { success: true };
  }
  try {
    const html = emailWrapper(`
      <h2 style="color: #023F62;">New Hire Document Packet</h2>
      <p style="font-size: 16px; line-height: 1.6; color: #333;">
        Attached is the new hire document packet for <strong>${applicantName}</strong> — ${positionTitle}.
      </p>
      ${customMessage ? `<p style="font-size: 15px; line-height: 1.6; color: #333; white-space: pre-wrap;">${customMessage.replace(/</g, '&lt;')}</p>` : ''}
      <p style="font-size: 14px; color: #666;">
        The PDF includes the applicant's information, all completed new hire forms with signatures,
        and the driver's license photo on file. Resume is attached separately if requested.
      </p>
    `);

    const safeName = applicantName.replace(/[^A-Za-z0-9]+/g, '_') || 'New_Hire';
    const attachments: Array<{ filename: string; content: Buffer }> = [
      { filename: `${safeName}_Hire_Packet.pdf`, content: Buffer.from(pdfBytes) },
      ...extraAttachments,
    ];

    const { data, error } = await resend.emails.send({
      from: `Cummin Landscape Supply <${FROM_EMAIL}>`,
      to,
      subject: `New Hire Documents — ${applicantName} (${positionTitle})`,
      html,
      attachments,
    });
    if (error) {
      console.error('Failed to send hiring packet:', error);
      return { success: false, error };
    }
    return { success: true, id: data?.id };
  } catch (error) {
    console.error('Failed to send hiring packet:', error);
    return { success: false, error };
  }
}

export async function sendDocumentsCompletedNotification(adminEmail: string, applicantName: string, positionTitle: string, offerLetterId: number) {
  const reviewUrl = `${BASE_URL}/admin/hiring/documents?offer=${offerLetterId}`;
  return sendEmail(adminEmail, `Documents Completed: ${applicantName}`, emailWrapper(`
    <h2 style="color: #023F62;">Documents Submitted</h2>
    <p style="font-size: 16px; line-height: 1.6; color: #333;">
      <strong>${applicantName}</strong> (${positionTitle}) has completed all new hire documents.
    </p>
    ${greenButton('Review Documents', reviewUrl)}
  `));
}

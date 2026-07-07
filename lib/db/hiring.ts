import { sql } from '@/lib/db';
import crypto from 'crypto';

function generateToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

// ============ JOB POSTINGS ============

export async function getJobPostings(status?: string) {
  if (status) {
    return sql`SELECT * FROM job_postings WHERE status = ${status} ORDER BY sort_order, created_at DESC`;
  }
  return sql`SELECT * FROM job_postings ORDER BY sort_order, created_at DESC`;
}

export async function getJobPostingBySlug(slug: string) {
  const rows = await sql`SELECT * FROM job_postings WHERE slug = ${slug} LIMIT 1`;
  return rows[0] || null;
}

export async function getJobPostingById(id: number) {
  const rows = await sql`SELECT * FROM job_postings WHERE id = ${id} LIMIT 1`;
  return rows[0] || null;
}

export async function createJobPosting(data: {
  title: string;
  slug: string;
  department?: string;
  location?: string;
  employment_type?: string;
  description?: string;
  requirements?: string;
  pay_range?: string;
  is_driver_position?: boolean;
  status?: string;
  sort_order?: number;
}) {
  const rows = await sql`
    INSERT INTO job_postings (title, slug, department, location, employment_type, description, requirements, pay_range, is_driver_position, status, sort_order)
    VALUES (${data.title}, ${data.slug}, ${data.department || null}, ${data.location || 'Conley, GA'}, ${data.employment_type || 'full_time'}, ${data.description || null}, ${data.requirements || null}, ${data.pay_range || null}, ${data.is_driver_position || false}, ${data.status || 'draft'}, ${data.sort_order || 0})
    RETURNING *
  `;
  return rows[0];
}

export async function updateJobPosting(id: number, data: Record<string, unknown>) {
  // Build SET clause dynamically using tagged template for each field
  const allowedFields = ['title', 'slug', 'department', 'location', 'employment_type', 'description', 'requirements', 'pay_range', 'is_driver_position', 'status', 'sort_order'];

  const updates: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (allowedFields.includes(key)) {
      updates[key] = value;
    }
  }

  if (Object.keys(updates).length === 0) return null;

  // Whitelisted per-field update — safe because `key` is in allowedFields.
  for (const [key, value] of Object.entries(updates)) {
    const v = value as string | number | boolean | null;
    switch (key) {
      case 'title':             await sql`UPDATE job_postings SET title = ${v}, updated_at = NOW() WHERE id = ${id}`; break;
      case 'slug':              await sql`UPDATE job_postings SET slug = ${v}, updated_at = NOW() WHERE id = ${id}`; break;
      case 'department':        await sql`UPDATE job_postings SET department = ${v}, updated_at = NOW() WHERE id = ${id}`; break;
      case 'location':          await sql`UPDATE job_postings SET location = ${v}, updated_at = NOW() WHERE id = ${id}`; break;
      case 'employment_type':   await sql`UPDATE job_postings SET employment_type = ${v}, updated_at = NOW() WHERE id = ${id}`; break;
      case 'description':       await sql`UPDATE job_postings SET description = ${v}, updated_at = NOW() WHERE id = ${id}`; break;
      case 'requirements':      await sql`UPDATE job_postings SET requirements = ${v}, updated_at = NOW() WHERE id = ${id}`; break;
      case 'pay_range':         await sql`UPDATE job_postings SET pay_range = ${v}, updated_at = NOW() WHERE id = ${id}`; break;
      case 'is_driver_position':await sql`UPDATE job_postings SET is_driver_position = ${v}, updated_at = NOW() WHERE id = ${id}`; break;
      case 'status':            await sql`UPDATE job_postings SET status = ${v}, updated_at = NOW() WHERE id = ${id}`; break;
      case 'sort_order':        await sql`UPDATE job_postings SET sort_order = ${v}, updated_at = NOW() WHERE id = ${id}`; break;
    }
  }

  const rows = await sql`SELECT * FROM job_postings WHERE id = ${id}`;
  return rows[0] || null;
}

export async function deleteJobPosting(id: number) {
  await sql`DELETE FROM job_postings WHERE id = ${id}`;
}

// ============ JOB APPLICATIONS ============

export async function getApplications(filters?: { status?: string; job_posting_id?: number }) {
  if (filters?.status && filters?.job_posting_id) {
    return sql`
      SELECT ja.*, jp.title as job_title
      FROM job_applications ja
      LEFT JOIN job_postings jp ON jp.id = ja.job_posting_id
      WHERE ja.status = ${filters.status} AND ja.job_posting_id = ${filters.job_posting_id}
      ORDER BY ja.created_at DESC
    `;
  }
  if (filters?.status) {
    return sql`
      SELECT ja.*, jp.title as job_title
      FROM job_applications ja
      LEFT JOIN job_postings jp ON jp.id = ja.job_posting_id
      WHERE ja.status = ${filters.status}
      ORDER BY ja.created_at DESC
    `;
  }
  if (filters?.job_posting_id) {
    return sql`
      SELECT ja.*, jp.title as job_title
      FROM job_applications ja
      LEFT JOIN job_postings jp ON jp.id = ja.job_posting_id
      WHERE ja.job_posting_id = ${filters.job_posting_id}
      ORDER BY ja.created_at DESC
    `;
  }
  return sql`
    SELECT ja.*, jp.title as job_title
    FROM job_applications ja
    LEFT JOIN job_postings jp ON jp.id = ja.job_posting_id
    ORDER BY ja.created_at DESC
  `;
}

export async function getApplicationById(id: number) {
  const rows = await sql`
    SELECT ja.*, jp.title as job_title, jp.is_driver_position
    FROM job_applications ja
    LEFT JOIN job_postings jp ON jp.id = ja.job_posting_id
    WHERE ja.id = ${id}
    LIMIT 1
  `;
  return rows[0] || null;
}

export async function getApplicationByToken(token: string) {
  const rows = await sql`
    SELECT ja.*, jp.title as job_title, jp.is_driver_position
    FROM job_applications ja
    LEFT JOIN job_postings jp ON jp.id = ja.job_posting_id
    WHERE ja.token = ${token}
    LIMIT 1
  `;
  return rows[0] || null;
}

export async function createApplication(data: {
  job_posting_id?: number | null;
  first_name: string;
  last_name: string;
  email: string;
  phone?: string;
  address?: string;
  city?: string;
  state?: string;
  zip_code?: string;
  date_of_birth?: string;
  ssn_last_four?: string;
  position_applied?: string;
  marital_status?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  drivers_license_state?: string;
  drivers_license_number?: string;
  drivers_license_expiration?: string;
  employment_history?: object[];
  criminal_charges_pending?: string;
  deferred_prosecution?: string;
  resume_url?: string;
  drivers_license_photo_url?: string;
}) {
  const token = generateToken();
  const rows = await sql`
    INSERT INTO job_applications (
      job_posting_id, token, first_name, last_name, email, phone,
      address, city, state, zip_code, date_of_birth, ssn_last_four,
      position_applied, marital_status, emergency_contact_name, emergency_contact_phone,
      drivers_license_state, drivers_license_number, drivers_license_expiration,
      employment_history, criminal_charges_pending, deferred_prosecution,
      resume_url, drivers_license_photo_url
    ) VALUES (
      ${data.job_posting_id || null}, ${token}, ${data.first_name}, ${data.last_name}, ${data.email}, ${data.phone || null},
      ${data.address || null}, ${data.city || null}, ${data.state || null}, ${data.zip_code || null},
      ${data.date_of_birth || null}, ${data.ssn_last_four || null},
      ${data.position_applied || null}, ${data.marital_status || null},
      ${data.emergency_contact_name || null}, ${data.emergency_contact_phone || null},
      ${data.drivers_license_state || null}, ${data.drivers_license_number || null},
      ${data.drivers_license_expiration || null},
      ${JSON.stringify(data.employment_history || [])}, ${data.criminal_charges_pending || null},
      ${data.deferred_prosecution || null},
      ${data.resume_url || null}, ${data.drivers_license_photo_url || null}
    ) RETURNING *
  `;
  return rows[0];
}

export async function updateApplicationStatus(id: number, status: string, reviewedBy?: number, notes?: string) {
  // Update status first
  await sql`UPDATE job_applications SET status = ${status}, updated_at = NOW() WHERE id = ${id}`;

  // Update reviewer if provided
  if (reviewedBy) {
    await sql`UPDATE job_applications SET reviewed_by = ${reviewedBy}, reviewed_at = NOW() WHERE id = ${id}`;
  }

  // Update notes if provided
  if (notes) {
    await sql`UPDATE job_applications SET admin_notes = ${notes} WHERE id = ${id}`;
  }

  const rows = await sql`
    SELECT ja.*, jp.title as job_title
    FROM job_applications ja
    LEFT JOIN job_postings jp ON jp.id = ja.job_posting_id
    WHERE ja.id = ${id}
  `;
  return rows[0] || null;
}

// ============ OFFER LETTERS ============

export async function getOfferLetters(status?: string) {
  if (status) {
    return sql`
      SELECT ol.*, ja.first_name, ja.last_name, ja.email, ja.phone
      FROM offer_letters ol
      LEFT JOIN job_applications ja ON ja.id = ol.application_id
      WHERE ol.status = ${status}
      ORDER BY ol.created_at DESC
    `;
  }
  return sql`
    SELECT ol.*, ja.first_name, ja.last_name, ja.email, ja.phone
    FROM offer_letters ol
    LEFT JOIN job_applications ja ON ja.id = ol.application_id
    ORDER BY ol.created_at DESC
  `;
}

export async function getOfferLetterById(id: number) {
  const rows = await sql`
    SELECT ol.*, ja.first_name, ja.last_name, ja.email, ja.phone, ja.address, ja.city, ja.state, ja.zip_code
    FROM offer_letters ol
    LEFT JOIN job_applications ja ON ja.id = ol.application_id
    WHERE ol.id = ${id}
    LIMIT 1
  `;
  return rows[0] || null;
}

export async function getOfferLetterByToken(token: string) {
  const rows = await sql`
    SELECT ol.*, ja.first_name, ja.last_name, ja.email, ja.phone, ja.address, ja.city, ja.state, ja.zip_code, jp.is_driver_position
    FROM offer_letters ol
    LEFT JOIN job_applications ja ON ja.id = ol.application_id
    LEFT JOIN job_postings jp ON jp.id = ja.job_posting_id
    WHERE ol.token = ${token}
    LIMIT 1
  `;
  return rows[0] || null;
}

export async function createOfferLetter(data: {
  application_id: number;
  position_title: string;
  department?: string;
  pay_rate: string;
  pay_type?: string;
  start_date?: string;
  schedule?: string;
  additional_terms?: string;
  letter_content?: string;
  created_by?: number;
}) {
  const token = generateToken();
  const rows = await sql`
    INSERT INTO offer_letters (
      application_id, token, position_title, department, pay_rate, pay_type,
      start_date, schedule, additional_terms, letter_content, created_by
    ) VALUES (
      ${data.application_id}, ${token}, ${data.position_title}, ${data.department || null},
      ${data.pay_rate}, ${data.pay_type || 'hourly'}, ${data.start_date || null},
      ${data.schedule || null}, ${data.additional_terms || null}, ${data.letter_content || null},
      ${data.created_by || null}
    ) RETURNING *
  `;
  return rows[0];
}

export async function updateOfferLetterStatus(id: number, status: string) {
  const timestampField = status === 'sent' ? 'sent_at' : status === 'viewed' ? 'viewed_at' : status === 'accepted' ? 'accepted_at' : status === 'declined' ? 'declined_at' : null;

  if (timestampField) {
    await sql`UPDATE offer_letters SET status = ${status}, updated_at = NOW() WHERE id = ${id}`;
    switch (timestampField) {
      case 'sent_at':     await sql`UPDATE offer_letters SET sent_at = NOW() WHERE id = ${id}`; break;
      case 'viewed_at':   await sql`UPDATE offer_letters SET viewed_at = NOW() WHERE id = ${id}`; break;
      case 'accepted_at': await sql`UPDATE offer_letters SET accepted_at = NOW() WHERE id = ${id}`; break;
      case 'declined_at': await sql`UPDATE offer_letters SET declined_at = NOW() WHERE id = ${id}`; break;
    }
    const rows = await sql`SELECT * FROM offer_letters WHERE id = ${id}`;
    return rows[0] || null;
  }

  const rows = await sql`UPDATE offer_letters SET status = ${status}, updated_at = NOW() WHERE id = ${id} RETURNING *`;
  return rows[0] || null;
}

export async function signOfferLetter(token: string, signatureUrl: string, signedName: string) {
  const rows = await sql`
    UPDATE offer_letters
    SET status = 'accepted',
        accepted_at = NOW(),
        candidate_signature_url = ${signatureUrl},
        candidate_signed_name = ${signedName},
        candidate_signed_at = NOW(),
        updated_at = NOW()
    WHERE token = ${token} AND status IN ('sent', 'viewed')
    RETURNING *
  `;
  return rows[0] || null;
}

// ============ HIRE DOCUMENT TEMPLATES ============

export async function getDocumentTemplates(includeDriverOnly?: boolean) {
  if (includeDriverOnly) {
    return sql`SELECT * FROM hire_document_templates WHERE is_active = true ORDER BY sort_order`;
  }
  return sql`SELECT * FROM hire_document_templates WHERE is_active = true AND is_driver_only = false ORDER BY sort_order`;
}

export async function getDocumentTemplateBySlug(slug: string) {
  const rows = await sql`SELECT * FROM hire_document_templates WHERE slug = ${slug} LIMIT 1`;
  return rows[0] || null;
}

export async function getDocumentTemplateById(id: number) {
  const rows = await sql`SELECT * FROM hire_document_templates WHERE id = ${id} LIMIT 1`;
  return rows[0] || null;
}

// ============ HIRE DOCUMENT SUBMISSIONS ============

export async function getDocumentSubmissions(offerLetterId: number) {
  return sql`
    SELECT ds.*, dt.name as template_name, dt.document_type, dt.slug as template_slug
    FROM hire_document_submissions ds
    LEFT JOIN hire_document_templates dt ON dt.id = ds.template_id
    WHERE ds.offer_letter_id = ${offerLetterId}
    ORDER BY dt.sort_order
  `;
}

export async function getDocumentSubmissionByToken(token: string) {
  const rows = await sql`
    SELECT ds.*, dt.name as template_name, dt.document_type, dt.form_fields, dt.instructions, dt.legal_text, dt.slug as template_slug,
           ol.position_title, ol.application_id,
           ja.first_name, ja.last_name, ja.email, ja.phone, ja.address, ja.city, ja.state, ja.zip_code,
           ja.date_of_birth, ja.ssn_last_four, ja.marital_status
    FROM hire_document_submissions ds
    LEFT JOIN hire_document_templates dt ON dt.id = ds.template_id
    LEFT JOIN offer_letters ol ON ol.id = ds.offer_letter_id
    LEFT JOIN job_applications ja ON ja.id = ol.application_id
    WHERE ds.token = ${token}
    LIMIT 1
  `;
  return rows[0] || null;
}

export async function createDocumentSubmissions(offerLetterId: number, templateIds: number[]) {
  const results = [];
  for (const templateId of templateIds) {
    const token = generateToken();
    const rows = await sql`
      INSERT INTO hire_document_submissions (offer_letter_id, template_id, token)
      VALUES (${offerLetterId}, ${templateId}, ${token})
      ON CONFLICT DO NOTHING
      RETURNING *
    `;
    if (rows[0]) results.push(rows[0]);
  }
  return results;
}

export async function submitDocument(token: string, formData: object, signatureUrl: string, signedName: string) {
  const rows = await sql`
    UPDATE hire_document_submissions
    SET form_data = ${JSON.stringify(formData)},
        signature_url = ${signatureUrl},
        signed_name = ${signedName},
        signed_at = NOW(),
        status = 'completed',
        updated_at = NOW()
    WHERE token = ${token} AND status = 'pending'
    RETURNING *
  `;
  return rows[0] || null;
}

export async function reviewDocumentSubmission(id: number, reviewedBy: number, notes?: string) {
  const rows = await sql`
    UPDATE hire_document_submissions
    SET status = 'reviewed',
        reviewed_by = ${reviewedBy},
        reviewed_at = NOW(),
        admin_notes = ${notes || null},
        updated_at = NOW()
    WHERE id = ${id}
    RETURNING *
  `;
  return rows[0] || null;
}

// ============ DASHBOARD / STATS ============

// ============ ONBOARDING CHECKLIST ============

export async function getChecklistTemplates(includeDriverOnly?: boolean) {
  if (includeDriverOnly) {
    return sql`SELECT * FROM onboarding_checklist_templates WHERE is_active = true ORDER BY sort_order`;
  }
  return sql`SELECT * FROM onboarding_checklist_templates WHERE is_active = true AND is_driver_only = false ORDER BY sort_order`;
}

export async function getOnboardingChecklist(offerLetterId: number) {
  return sql`
    SELECT ci.*, ct.name, ct.category, ct.description, ct.is_driver_only,
           CONCAT(u.first_name, ' ', u.last_name) as completed_by_name
    FROM onboarding_checklist_items ci
    LEFT JOIN onboarding_checklist_templates ct ON ct.id = ci.template_id
    LEFT JOIN users u ON u.id = ci.completed_by
    WHERE ci.offer_letter_id = ${offerLetterId}
    ORDER BY ct.sort_order
  `;
}

export async function createOnboardingChecklist(offerLetterId: number, isDriverPosition: boolean) {
  const templates = await getChecklistTemplates(isDriverPosition);
  const results = [];
  for (const t of templates) {
    const rows = await sql`
      INSERT INTO onboarding_checklist_items (offer_letter_id, template_id)
      VALUES (${offerLetterId}, ${(t as any).id})
      ON CONFLICT DO NOTHING
      RETURNING *
    `;
    if (rows[0]) results.push(rows[0]);
  }
  return results;
}

export async function toggleChecklistItem(id: number, completed: boolean, userId: number, notes?: string) {
  if (completed) {
    const rows = await sql`
      UPDATE onboarding_checklist_items
      SET completed = true, completed_by = ${userId}, completed_at = NOW(),
          notes = COALESCE(${notes || null}, notes), updated_at = NOW()
      WHERE id = ${id}
      RETURNING *
    `;
    return rows[0] || null;
  } else {
    const rows = await sql`
      UPDATE onboarding_checklist_items
      SET completed = false, completed_by = NULL, completed_at = NULL, updated_at = NOW()
      WHERE id = ${id}
      RETURNING *
    `;
    return rows[0] || null;
  }
}

export async function updateChecklistItemNotes(id: number, notes: string) {
  const rows = await sql`
    UPDATE onboarding_checklist_items SET notes = ${notes}, updated_at = NOW()
    WHERE id = ${id} RETURNING *
  `;
  return rows[0] || null;
}

// ============ DASHBOARD / STATS ============

export async function getHiringStats() {
  const rows = await sql`
    SELECT
      (SELECT COUNT(*) FROM job_postings WHERE status = 'active') as active_postings,
      (SELECT COUNT(*) FROM job_applications WHERE status = 'new') as new_applications,
      (SELECT COUNT(*) FROM job_applications WHERE status = 'reviewing') as reviewing,
      (SELECT COUNT(*) FROM job_applications WHERE status = 'interview') as interviews,
      (SELECT COUNT(*) FROM job_applications WHERE status = 'offered') as offered,
      (SELECT COUNT(*) FROM job_applications WHERE status = 'hired') as hired,
      (SELECT COUNT(*) FROM offer_letters WHERE status = 'sent' OR status = 'viewed') as pending_offers,
      (SELECT COUNT(*) FROM offer_letters WHERE status = 'accepted') as accepted_offers,
      (SELECT COUNT(*) FROM hire_document_submissions WHERE status = 'pending') as pending_documents,
      (SELECT COUNT(*) FROM hire_document_submissions WHERE status = 'completed') as completed_documents
  `;
  return rows[0];
}

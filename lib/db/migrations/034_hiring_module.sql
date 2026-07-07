-- Hiring Module: job postings, applications, offer letters, new hire documents

-- JOB POSTINGS
CREATE TABLE IF NOT EXISTS job_postings (
  id SERIAL PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  slug VARCHAR(200) NOT NULL UNIQUE,
  department VARCHAR(100),
  location VARCHAR(200) DEFAULT 'Conley, GA',
  employment_type VARCHAR(50) DEFAULT 'full_time',
  description TEXT,
  requirements TEXT,
  pay_range VARCHAR(100),
  is_driver_position BOOLEAN DEFAULT false,
  status VARCHAR(20) DEFAULT 'draft',
  sort_order INTEGER DEFAULT 0,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_job_postings_status ON job_postings(status);
CREATE INDEX IF NOT EXISTS idx_job_postings_slug ON job_postings(slug);

-- JOB APPLICATIONS
CREATE TABLE IF NOT EXISTS job_applications (
  id SERIAL PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  job_posting_id INTEGER REFERENCES job_postings(id),
  token VARCHAR(100) NOT NULL UNIQUE,

  -- Personal info
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  email VARCHAR(200) NOT NULL,
  phone VARCHAR(30),
  address TEXT,
  city VARCHAR(100),
  state VARCHAR(50),
  zip_code VARCHAR(20),
  date_of_birth DATE,
  ssn_last_four VARCHAR(4),

  -- Position info
  position_applied VARCHAR(100),
  marital_status VARCHAR(30),
  emergency_contact_name VARCHAR(200),
  emergency_contact_phone VARCHAR(30),

  -- Driver's license
  drivers_license_state VARCHAR(50),
  drivers_license_number VARCHAR(100),
  drivers_license_expiration DATE,

  -- Employment history (JSON array of up to 3 employers)
  employment_history JSONB DEFAULT '[]',

  -- Background questions
  criminal_charges_pending TEXT,
  deferred_prosecution TEXT,

  -- Resume / attachments (Vercel Blob URLs)
  resume_url TEXT,
  drivers_license_photo_url TEXT,

  -- Pipeline
  status VARCHAR(30) DEFAULT 'new',
  admin_notes TEXT,
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TIMESTAMP,

  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_job_applications_token ON job_applications(token);
CREATE INDEX IF NOT EXISTS idx_job_applications_status ON job_applications(status);
CREATE INDEX IF NOT EXISTS idx_job_applications_posting ON job_applications(job_posting_id);
CREATE INDEX IF NOT EXISTS idx_job_applications_email ON job_applications(email);

-- OFFER LETTERS
CREATE TABLE IF NOT EXISTS offer_letters (
  id SERIAL PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  application_id INTEGER REFERENCES job_applications(id),
  token VARCHAR(100) NOT NULL UNIQUE,

  -- Offer details
  position_title VARCHAR(200) NOT NULL,
  department VARCHAR(100),
  pay_rate VARCHAR(100),
  pay_type VARCHAR(30) DEFAULT 'hourly',
  start_date DATE,
  schedule TEXT,
  additional_terms TEXT,

  -- Letter content (HTML)
  letter_content TEXT,

  -- Status tracking
  status VARCHAR(30) DEFAULT 'draft',
  sent_at TIMESTAMP,
  viewed_at TIMESTAMP,
  accepted_at TIMESTAMP,
  declined_at TIMESTAMP,

  -- Candidate signature
  candidate_signature_url TEXT,
  candidate_signed_name VARCHAR(200),
  candidate_signed_at TIMESTAMP,

  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_offer_letters_token ON offer_letters(token);
CREATE INDEX IF NOT EXISTS idx_offer_letters_status ON offer_letters(status);
CREATE INDEX IF NOT EXISTS idx_offer_letters_application ON offer_letters(application_id);

-- HIRE DOCUMENT TEMPLATES (the forms new hires need to complete)
CREATE TABLE IF NOT EXISTS hire_document_templates (
  id SERIAL PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  slug VARCHAR(200) NOT NULL UNIQUE,
  description TEXT,
  document_type VARCHAR(50) NOT NULL,
  is_driver_only BOOLEAN DEFAULT false,
  is_required BOOLEAN DEFAULT true,
  sort_order INTEGER DEFAULT 0,

  -- Form field definitions (JSON array)
  -- Each field: { name, label, type, required, options?, placeholder?, section? }
  form_fields JSONB NOT NULL DEFAULT '[]',

  -- Static content / instructions shown to the candidate
  instructions TEXT,
  legal_text TEXT,

  -- Employer pre-fill fields (JSON)
  employer_fields JSONB DEFAULT '{}',

  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hire_doc_templates_slug ON hire_document_templates(slug);

-- HIRE DOCUMENT SUBMISSIONS (completed forms from new hires)
CREATE TABLE IF NOT EXISTS hire_document_submissions (
  id SERIAL PRIMARY KEY,
  offer_letter_id INTEGER REFERENCES offer_letters(id),
  template_id INTEGER REFERENCES hire_document_templates(id),
  token VARCHAR(100) NOT NULL UNIQUE,

  -- Completed form data
  form_data JSONB NOT NULL DEFAULT '{}',

  -- Signature
  signature_url TEXT,
  signed_name VARCHAR(200),
  signed_at TIMESTAMP,

  -- Status
  status VARCHAR(30) DEFAULT 'pending',
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TIMESTAMP,
  admin_notes TEXT,

  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hire_doc_subs_token ON hire_document_submissions(token);
CREATE INDEX IF NOT EXISTS idx_hire_doc_subs_offer ON hire_document_submissions(offer_letter_id);
CREATE INDEX IF NOT EXISTS idx_hire_doc_subs_status ON hire_document_submissions(status);

-- Seed default document templates matching actual Cummin forms
INSERT INTO hire_document_templates (name, slug, document_type, is_driver_only, is_required, sort_order, instructions, legal_text, form_fields) VALUES

-- I-9 Employment Eligibility
('Employment Eligibility Verification (I-9)', 'i9-employment-eligibility', 'i9', false, true, 1,
 'Complete Section 1 no later than your first day of employment. Read all instructions carefully before completing this form.',
 'I am aware that federal law provides for imprisonment and/or fines for false statements or use of false documents in connection with the completion of this form. I attest, under penalty of perjury, that I am (check one of the following boxes):',
 '[
   {"name":"last_name","label":"Last Name (Family Name)","type":"text","required":true,"section":"Section 1"},
   {"name":"first_name","label":"First Name (Given Name)","type":"text","required":true,"section":"Section 1"},
   {"name":"middle_initial","label":"Middle Initial","type":"text","required":false,"section":"Section 1"},
   {"name":"other_last_names","label":"Other Last Names Used (if any)","type":"text","required":false,"section":"Section 1"},
   {"name":"address","label":"Address (Street Number and Name)","type":"text","required":true,"section":"Section 1"},
   {"name":"apt_number","label":"Apt. Number","type":"text","required":false,"section":"Section 1"},
   {"name":"city","label":"City or Town","type":"text","required":true,"section":"Section 1"},
   {"name":"state","label":"State","type":"state_select","required":true,"section":"Section 1"},
   {"name":"zip_code","label":"ZIP Code","type":"text","required":true,"section":"Section 1"},
   {"name":"date_of_birth","label":"Date of Birth (mm/dd/yyyy)","type":"date","required":true,"section":"Section 1"},
   {"name":"ssn","label":"U.S. Social Security Number","type":"ssn","required":true,"section":"Section 1"},
   {"name":"email","label":"Employee''s E-mail Address","type":"email","required":false,"section":"Section 1"},
   {"name":"phone","label":"Employee''s Telephone Number","type":"phone","required":false,"section":"Section 1"},
   {"name":"citizenship_status","label":"Citizenship / Immigration Status","type":"radio","required":true,"section":"Section 1","options":["A citizen of the United States","A noncitizen national of the United States","A lawful permanent resident","An alien authorized to work"]},
   {"name":"alien_registration_number","label":"Alien Registration Number/USCIS Number","type":"text","required":false,"section":"Section 1"},
   {"name":"i94_number","label":"Form I-94 Admission Number","type":"text","required":false,"section":"Section 1"},
   {"name":"foreign_passport_number","label":"Foreign Passport Number","type":"text","required":false,"section":"Section 1"},
   {"name":"country_of_issuance","label":"Country of Issuance","type":"text","required":false,"section":"Section 1"},
   {"name":"work_auth_expiration","label":"Expiration Date (if applicable)","type":"date","required":false,"section":"Section 1"}
 ]'::jsonb),

-- W-4 Federal Tax Withholding
('Federal W-4 Tax Withholding', 'w4-federal-withholding', 'w4', false, true, 2,
 'Complete Form W-4 so that your employer can withhold the correct federal income tax from your pay.',
 'Under penalties of perjury, I declare that this certificate, to the best of my knowledge and belief, is true, correct, and complete.',
 '[
   {"name":"first_name","label":"First name and middle initial","type":"text","required":true,"section":"Step 1"},
   {"name":"last_name","label":"Last name","type":"text","required":true,"section":"Step 1"},
   {"name":"address","label":"Address","type":"text","required":true,"section":"Step 1"},
   {"name":"city_state_zip","label":"City or town, state, and ZIP code","type":"text","required":true,"section":"Step 1"},
   {"name":"ssn","label":"Social security number","type":"ssn","required":true,"section":"Step 1"},
   {"name":"filing_status","label":"Filing Status","type":"radio","required":true,"section":"Step 1","options":["Single or Married filing separately","Married filing jointly or Qualifying surviving spouse","Head of household"]},
   {"name":"multiple_jobs","label":"Multiple Jobs or Spouse Works (check if applicable)","type":"checkbox","required":false,"section":"Step 2"},
   {"name":"qualifying_children","label":"Number of qualifying children under age 17 x $2,000","type":"currency","required":false,"section":"Step 3"},
   {"name":"other_dependents","label":"Number of other dependents x $500","type":"currency","required":false,"section":"Step 3"},
   {"name":"total_credits","label":"Total credits (Step 3)","type":"currency","required":false,"section":"Step 3"},
   {"name":"other_income","label":"Other income (not from jobs)","type":"currency","required":false,"section":"Step 4"},
   {"name":"deductions","label":"Deductions","type":"currency","required":false,"section":"Step 4"},
   {"name":"extra_withholding","label":"Extra withholding per pay period","type":"currency","required":false,"section":"Step 4"}
 ]'::jsonb),

-- G-4 Georgia State Withholding
('Georgia G-4 Withholding Certificate', 'g4-georgia-withholding', 'g4', false, true, 3,
 'Complete this form so your employer can withhold the correct Georgia state income tax from your pay.',
 'I certify under penalty of perjury that I am entitled to the number of withholding allowances or the exemption from withholding claimed on this Form G-4.',
 '[
   {"name":"full_name","label":"Your Full Name","type":"text","required":true,"section":"Personal Info"},
   {"name":"ssn","label":"Social Security Number","type":"ssn","required":true,"section":"Personal Info"},
   {"name":"address","label":"Home Address (Number, Street, or Rural Route)","type":"text","required":true,"section":"Personal Info"},
   {"name":"city_state_zip","label":"City, State and ZIP Code","type":"text","required":true,"section":"Personal Info"},
   {"name":"marital_status","label":"Marital Status","type":"radio","required":true,"section":"Withholding","options":["A. Single: Enter 0 or 1","B. Married Filing Joint, both spouses working: Enter 0 or 1","C. Married Filing Joint, one spouse working: Enter 0, 1, or 2","D. Married Filing Separate","E. Head of Household: Enter 0 or 1"]},
   {"name":"dependent_allowances","label":"Dependent Allowances","type":"text","required":false,"section":"Withholding"},
   {"name":"additional_allowances","label":"Additional Allowances","type":"text","required":false,"section":"Withholding"},
   {"name":"additional_withholding","label":"Additional Withholding Amount","type":"currency","required":false,"section":"Withholding"},
   {"name":"exempt","label":"Exempt from Georgia withholding","type":"checkbox","required":false,"section":"Withholding"}
 ]'::jsonb),

-- Direct Deposit
('Direct Deposit Agreement', 'direct-deposit', 'direct_deposit', false, true, 4,
 'Complete this form to authorize Cummin Landscape Supply to initiate automatic deposits to your bank account.',
 'I hereby authorize Cummin Landscape Supply to initiate automatic deposits to my account at the financial institution named below. I also authorize Cummin Landscape Supply to make withdrawals from this account in the event that a credit entry is made in error. This agreement will remain in effect until Cummin Landscape Supply receives a written notice of cancellation from me or my financial institution, or until I submit a new direct deposit form to the Payroll Department.',
 '[
   {"name":"bank_name","label":"Name of Financial Institution","type":"text","required":true,"section":"Account Information"},
   {"name":"routing_number","label":"Routing Number","type":"text","required":true,"section":"Account Information"},
   {"name":"account_number","label":"Account Number","type":"text","required":true,"section":"Account Information"},
   {"name":"account_type","label":"Account Type","type":"radio","required":true,"section":"Account Information","options":["Checking","Savings"]}
 ]'::jsonb),

-- Background Check Authorization
('Background Check Authorization', 'background-check', 'background_check', false, true, 5,
 'Please review and sign the background check authorization form.',
 'I acknowledge receipt of the separate stand-alone Disclosure and certify that I have read and understand it and this authorization. I hereby authorize the obtaining of "consumer reports" and/or "investigative consumer reports" by Cummin Landscape Supply at any time after receipt of this authorization and throughout my employment, if applicable. To this end, I hereby authorize, without reservation, any law enforcement agency, administrator, state or federal agency, institution, school or university (public or private), information service bureau, employer, or insurance company to furnish any and all background information requested by IntelliCorp Records, 3000 Auburn Drive, Ste 410, Beachwood, Ohio 44122. Tel No, 1-888-946-8355.',
 '[
   {"name":"full_name","label":"Last name, First name & Middle","type":"text","required":true,"section":"Personal Info"},
   {"name":"date_of_birth","label":"Date of Birth","type":"date","required":true,"section":"Personal Info"},
   {"name":"address","label":"Current Address & years lived there","type":"text","required":true,"section":"Personal Info"},
   {"name":"other_names","label":"Any other last names used","type":"text","required":false,"section":"Personal Info"},
   {"name":"contact_current_employer","label":"Authorize contact of current employer","type":"radio","required":true,"section":"Authorization","options":["I do","I do not"]}
 ]'::jsonb),

-- DOT Drug & Alcohol Release (drivers only)
('DOT Drug & Alcohol Testing Release', 'dot-drug-alcohol-release', 'dot_release', true, true, 6,
 'Section I: To be completed by the new employer, signed by the employee, and transmitted to the previous employer. This is required per 49 CFR Part 40.',
 'I hereby authorize release of information from my Department of Transportation regulated drug and alcohol testing records by my previous employer to Cummin Landscape Supply.',
 '[
   {"name":"employee_name","label":"Employee Printed or Typed Name","type":"text","required":true,"section":"Section I"},
   {"name":"employee_ssn","label":"Employee SS or ID Number","type":"ssn","required":true,"section":"Section I"},
   {"name":"previous_employer","label":"Previous Employer Name or C/TPA","type":"text","required":true,"section":"Section I - Previous Employer"},
   {"name":"previous_employer_address","label":"Previous Employer Address","type":"text","required":true,"section":"Section I - Previous Employer"},
   {"name":"previous_employed_from","label":"Employed From","type":"date","required":true,"section":"Section I - Previous Employer"},
   {"name":"previous_employed_to","label":"Employed To","type":"date","required":true,"section":"Section I - Previous Employer"},
   {"name":"previous_employer_phone","label":"Previous Employer Phone","type":"phone","required":false,"section":"Section I - Previous Employer"},
   {"name":"previous_employer_representative","label":"Designated Employer Representative (if known)","type":"text","required":false,"section":"Section I - Previous Employer"}
 ]'::jsonb)

ON CONFLICT (slug) DO NOTHING;

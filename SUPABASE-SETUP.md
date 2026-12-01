# BioStudy account, notes and admin setup

This update keeps the existing static BioStudy site and adds an optional Supabase backend.

## 1. Create the Supabase project
1. Create a project in Supabase.
2. Open **SQL Editor**.
3. Run the complete contents of `supabase-schema.sql` from this repository.
4. In **Project Settings → API Keys**, copy the Project URL and the publishable key (or legacy anon key).

## 2. Add the public browser configuration
Edit `supabase-config.js`:
- Put the Project URL in `url`.
- Put the publishable/anon key in `anonKey`.

This file is delivered to browsers, so the key must be the publishable/anon key only. Never put a `service_role`, secret, or database password here. The schema uses Row Level Security (RLS) so the browser client can only perform approved actions.

## 3. Create the administrator account
1. Open the deployed BioStudy website and create your account with your email.
2. Confirm your email if Supabase asks you to.
3. In Supabase **SQL Editor**, run the final UPDATE statement from `supabase-schema.sql`, replacing `YOUR_EMAIL@example.com` with your exact account email.
4. Sign out and sign in again. The Admin button will appear for that account.

New registrations are always created with the `student` role. Do not add admin role to the public sign-up form.

## 4. What is included
- Email/password registration and login.
- Private notes for each signed-in student, with local-only notes available before backend setup.
- A migration path that copies existing local notes to the signed-in account after the first successful sign-in.
- Admin-only upload and deletion of PDF resources (maximum 20 MB each).
- Admin-only creation, editing and deletion of a shared question bank.
- Students can view and download course PDFs through short-lived signed URLs.

## 5. Important limits
- Before steps 1–2 are complete, account sign-in and cloud sync remain disabled; local notes still work in that browser.
- Existing six courses, Ecology lesson content and the current 40-question exam are preserved. The new question bank is a separate managed content library; it does not silently overwrite the existing exam.
- Supabase email confirmation and password rules depend on the project’s Auth settings.
- Keep the schema's RLS policies enabled. Do not expose any service key in browser code.

## 6. Test checklist
- Register a student and confirm a profile is created with role `student`.
- Save a note, sign out, sign in, and verify it is still present.
- Create a second student and confirm the first student's notes are not visible.
- Promote the owner account to `admin` using the SQL statement above.
- Upload a PDF and test a student download.
- Confirm a student cannot see or open the Admin screen.

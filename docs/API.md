# NSTC Admin — API reference

Base path `/api`. JSON in and out (UTF-8, Khmer supported). All timestamps are ISO-8601. Dates are `YYYY-MM-DD`.

## Conventions

**Authentication.** `POST /api/auth/login` sets an `HttpOnly`, `Secure`, `SameSite=Strict` session cookie (`__Host-nstc_sid` in production) and returns a `csrfToken`.

**CSRF.** Every `POST`, `PUT`, `PATCH` and `DELETE` from a signed-in session must send `X-CSRF-Token: <csrfToken>`. Requests carrying an `Origin` header from another host are rejected.

**Authorization.** Each endpoint names a permission (`module.action`). The server checks it on every request; the UI hiding a button is not the control. The Super Administrator role holds every permission.

**Department scope.** Roles with scope `department` only see and change records of the user's own department. A department-scoped request for another department's record returns `403`, or `404` for events.

**Lists.** List endpoints are server-paginated:
- Query: `page` (from 1), `pageSize` (1–100, default 10), `q` (search), `sort`, `dir` (`asc`/`desc`), plus the filters listed for each endpoint.
- Response: `{ data: [...], page, pageSize, total, totalPages }`.

**Exports.** Export endpoints take the same filters plus `format=xlsx|pdf`, return a file download, and write a `data.export` or `report.export` audit entry.

### Errors

Every error has the shape `{ "error": { "code", "message", "details"? } }`.

| Status | code | Meaning |
| --- | --- | --- |
| 400 | `bad_request` | Validation failed. `details.fields` maps each field name to a message. |
| 401 | `unauthorized`, `mfa_invalid` | Not signed in, or the MFA code is wrong or was already used. |
| 403 | `forbidden`, `csrf` | Missing permission, or a bad or missing CSRF token. |
| 403 | `mfa_required`, `mfa_setup_required`, `password_change_required` | The sign-in step that is still pending. |
| 404 | `not_found` | The record does not exist or is outside your scope. |
| 409 | `conflict` | A duplicate value, or the record is still in use. `details.fields` names the field when known. |
| 413 | `too_large` | The request body is too large. |
| 422 | `import_invalid` | An Excel import failed; `errors` lists each row's problems. |
| 429 | `rate_limited` | Too many requests (signed-in sessions: 1,200 per minute each, `API_RATE_LIMIT`). |
| 503 | `maintenance` | Maintenance mode is on (Super Administrators are not blocked). |

## Health (no authentication)

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/health` | Liveness. |
| GET | `/api/health/ready` | Readiness: checks the database connection. `503` if unavailable. |
| GET | `/api/public/settings` | Institution name, titles, languages, password policy summary, maintenance flag (for the sign-in page). |
| GET | `/api/public/logo` | The custom institution logo, if one was uploaded. |

## Authentication — `/api/auth`

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| POST | `/auth/login` | `{ login, password, remember? }` | `login` is a username or e-mail. Returns `{ csrfToken, next }`; `next` is `null`, `mfa` or `mfa_setup`. Wrong password, unknown user, and locked or inactive accounts all return the same `401`. Rate-limited per account and address (20 per 15 minutes) and by failed attempts per address (100 per 15 minutes); progressive per-account lockout. |
| POST | `/auth/logout` | — | Revokes the session. |
| GET | `/auth/me` | — | `{ user, csrfToken, next }`; `next` may also be `change_password`. |
| POST | `/auth/mfa/setup` | — | Starts TOTP enrolment. Returns `{ secret, otpauthUrl, qrDataUrl }`. |
| POST | `/auth/mfa/enable` | `{ code }` | Confirms enrolment with a 6-digit code; rotates the session token. Returns `{ recoveryCodes }`: ten one-time codes, shown only this once. A new enrolment replaces the old codes. |
| POST | `/auth/mfa/verify` | `{ code }` | Second sign-in step. Replayed codes are rejected. |
| POST | `/auth/mfa/recover` | `{ code }` | Second sign-in step with a recovery code (`ABCDE-23456`; case, spaces and dashes are ignored) instead of the app. Each code works once. Rotates the session token, notifies the user, and returns `{ remaining }`. |
| GET | `/auth/mfa/recovery-codes` | — | `{ remaining }` unused codes. Needs a session that completed MFA. |
| POST | `/auth/mfa/recovery-codes` | `{ password }` | Replaces all codes with a new set; returns `{ recoveryCodes }`. Needs the password and a session that completed MFA. |
| POST | `/auth/password` | `{ currentPassword, newPassword }` | Applies the password policy and history; signs out the user's other sessions. |
| POST | `/auth/forgot` | `{ login }` | Always `202`. For a real account, notifies administrators who hold `users.manage`. |
| PATCH | `/auth/preferences` | `{ language: "km" \| "en" }` | Saves the user's preferred language. |

## Dashboard — `dashboard.view`

| Method | Path | Description |
| --- | --- | --- |
| GET | `/dashboard/summary` | Total, male and female athletes; coaches; intern coaches; departments; active users; pending approvals (with a breakdown). |
| GET | `/dashboard/charts` | `growthByYear`, `registrationTrend` (12 months), `coachesBySport`, `documents` (licence and passport status), `byDepartment`. |
| GET | `/dashboard/departments` | Paginated department overview: total athletes, `license_pct`, `passport_pct`, `female_pct`. |

## Users — `users.*`

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/users` | view | Filters: `q` (name, username, e-mail, department), `role_id`, `status`, `department_id`. Sort: `name`, `username`, `email`, `role`, `department`, `status`, `created_at`, `last_login_at`. |
| GET | `/users/options` | view | Active users for pickers. |
| GET | `/users/export` | export | Same filters as the list; `format=xlsx\|pdf`. |
| POST | `/users` | create | Fields: `last_name_km`, `given_name_km`, `last_name_en`, `given_name_en` (or `full_name_km` + `full_name_en`), `username` (optional: generated from the English name, e.g. `sok.dara`, `sok.dara2`), `department_id` (organization; required for organization-level roles such as Representative), `position` (optional), `role_id`, `email` (optional), `phone`, `gender`, `status` (`active`/`pending`), `preferred_language`, `password?`, `password_confirmation?`. Display names are stored as `<last> <given>`. If `password` is omitted, returns a one-time `temporaryPassword`; the user must change it at first sign-in. |
| GET | `/users/:id` | view | Profile. |
| PATCH | `/users/:id` | edit | Partial update. Changing the role revokes the user's sessions. |
| POST | `/users/:id/status` | edit (`approve` for pending → active) | `{ status: active\|inactive\|suspended, reason? }`. |
| POST | `/users/:id/unlock` | edit | Clears a lockout. |
| POST | `/users/:id/reset-password` | manage | Returns a one-time `temporaryPassword`; revokes the user's sessions. |
| POST | `/users/:id/reset-mfa` | manage | Clears MFA enrolment and recovery codes. |
| DELETE | `/users/:id` | delete | Audit records are kept. |
| GET | `/users/:id/activity` | view | Paginated audit entries by or about the user. |
| POST, GET | `/users/:id/photo` | edit, view | Multipart field `photo` (PNG/JPEG/WebP, up to 3 MB). |
| GET | `/users/import/template` | create | The Excel template. |
| POST | `/users/import` | create | Multipart field `file` (.xlsx, up to 2,000 rows). All-or-nothing; creates `pending` accounts. |

Protection rules, enforced on every user endpoint:
- Only a Super Administrator can modify a Super Administrator account or assign that role.
- Non-super-admins can only assign roles whose permissions they hold themselves.
- Nobody can change their own role or status, or delete their own account.
- At least one active Super Administrator always remains.

## Roles and permissions — `roles.*`

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/permissions` | view | The catalogue: modules × actions (`view`, `create`, `edit`, `delete`, `approve`, `export`, `manage`). |
| GET | `/roles`, `/roles/:id` | view | Each role with its `permissions` and `user_count`. |
| GET | `/roles/options` | signed in | For pickers. |
| POST | `/roles` | create + manage | `{ key, name_km, name_en, description, scope: system\|department, requires_mfa, permissions[] }`. |
| PATCH | `/roles/:id` | edit | Name, description, scope, MFA. Built-in role keys cannot change. |
| PUT | `/roles/:id/permissions` | manage | `{ permissions: [codes] }` replaces the role's permissions. The audit entry lists added and removed codes. |
| DELETE | `/roles/:id` | delete | Custom roles with no users only. |

The `super_admin` role is protected and cannot be edited by anyone. Non-super-admins cannot edit their own role, and cannot grant or remove permissions they do not hold.

## Departments and sports

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/departments` | departments.view | Organizations. Filters: `q`, `status`, and the column filters `id`, `name`, `short_name`, `group_type` (`core`/`asian_olympic`/`paralympic`/`other`), `org_label`, `sport_id`. Sort: `id`, `name_km`, `code`, `group_type`, `org_label`. Includes sport, logo flag, manager, administrator and athlete, coach and user counts. |
| GET | `/departments/options` | signed in | For pickers. |
| GET | `/departments/export` | departments.export | `format=xlsx\|pdf`. |
| GET | `/departments/:id`, `/departments/:id/stats` | departments.view | Details and statistics: athletes by gender, coaches, interns, documents, by sport, users, upcoming events. |
| POST | `/departments` | departments.create | `{ name_km*, sport_id*, group_type*, name_en, code (short name), org_label, description, phone, email, address, manager_id, admin_id }` (* required). |
| POST, GET | `/departments/:id/logo` | departments.edit, signed in | Upload (multipart `logo`, PNG/JPEG/WebP up to 2 MB) or load the organization logo. |
| PATCH | `/departments/:id` | departments.edit | Assigns the manager and administrator, who must be active users of the department; unassigned users are moved into it. |
| POST | `/departments/:id/status` | departments.edit | `{ status: active\|inactive }`. |
| DELETE | `/departments/:id` | departments.delete | Only when no users, athletes or coaches remain. |

Built-in organizations (`is_system: true`, `system_key` `nstc_admin` and `admin_team`) are created by the seed. They cannot be deleted or deactivated, and their `sport_id` and `group_type` may be `null`.
| GET | `/sports` | signed in | Reference list. |
| POST, PATCH, DELETE | `/sports`, `/sports/:id` | sports.create / edit / delete | A sport cannot be deleted while athletes or coaches use it. |

## Athletes (`athletes.*`) and coaches (`coaches.*`)

The same endpoints exist under `/athletes` and `/coaches`.

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/athletes` | view | Filters: `q`, `gender`, `department_id`, `sport_id`, `status` (default hides archived; `all` shows everything), `age_min`, `age_max`, `joined_from`, `joined_to`, `coach_id` (athletes), `is_intern` (coaches). |
| GET | `/athletes/options`, `/athletes/export` | view, export | |
| GET | `/athletes/:id` | view | Includes `documents` when the caller has `documents.view`. |
| GET | `/athletes/:id/history` | view | Audit trail of the record and its documents. |
| POST | `/athletes` | create | Records created by users without `approve` start as `pending`. `attributes` is a free key–value object for sport-specific data. |
| PATCH | `/athletes/:id` | edit | Archived records must be restored first. |
| POST | `/athletes/:id/approve` | approve | pending → active. |
| POST | `/athletes/:id/deactivate` | edit | active → inactive. |
| POST | `/athletes/:id/activate` | approve | inactive → active. |
| POST | `/athletes/:id/archive` | edit | Takes an optional `{ reason }`. |
| POST | `/athletes/:id/restore` | edit | archived → active. |
| DELETE | `/athletes/:id` | delete | Archived records only; also removes their documents. |
| POST, GET | `/athletes/:id/photo` | edit, view | Photo upload and download. |

Athlete fields: `athlete_code`, `full_name_km`, `full_name_en`, `gender`, `date_of_birth`, `national_id`, `phone`, `address`, `department_id`, `sport_id`, `coach_id`, `joined_on`, `attributes`.

Coach fields: `coach_code`, `full_name_km`, `full_name_en`, `gender`, `date_of_birth`, `phone`, `email`, `department_id`, `sport_id`, `is_intern`, `qualification`, `joined_on`, `attributes`.

## People registry and officials

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/people` | view on at least one of athletes / coaches / officials | One list of athletes, coaches and officials (only the kinds you may view). Each row has `kind` (`athlete`/`coach`/`official`), `role` (`athlete`, `coach`, `intern_coach`, `inspector`, `manager`; presidents and technical officers have their own pages and are not included), `level`, `license_status`, `medal_status`, `medal_count`, organization and sport. Advanced search: `last_name_km`, `given_name_km`, `last_name_en`, `given_name_en` (family name first in full names), `date_of_birth`, `email`, `phone`, `role` (comma list), `created_on`, `created_year`, `event_id`, `department_id`, `gender` (comma list), `state` (`verified`,`requesting`), `level` (`senior`,`development`), `license` (`verified`/`requesting`/`rejected`/`none`), `medal` (`accepted`/`requesting`/`rejected`); column filters `id`, `name_km`, `name_en`, `age`, `competition`, `organization`; `q` (names in either language, code, phone ignoring spaces, e-mail); `include_archived=true`. Sort keys: `id`, `name_km`, `name_en`, `gender`, `date_of_birth`, `age`, `state`, `role`, `competition`, `competition_km`, `organization`, `organization_km`, `license`, `medal`, `created_at`. Search text is matched literally (`%`, `_` are not wildcards), Khmer zero-width spaces count as spaces, a non-numeric or out-of-range `id`/`age` matches nobody, and unknown `level`/`license`/`medal` values are ignored. The export follows the same filters and sort. |
| GET | `/people/facets` | as above | Years created and events for the search selects. |
| GET | `/people/export` | export on one of the modules | Excel or PDF of the filtered list. |
| GET, POST, PATCH, DELETE … | `/officials…` | `officials.*` | Presidents, technical officers, inspectors and managers: same endpoints as athletes and coaches (list, options, export, detail, history, create, edit, approve, archive, restore, activate, deactivate, delete, photo). Field `role`: `president`, `technical_officer`, `inspector` or `manager`. List filters `role`, `id`, `name`, `phone`, `job_title`, `organization`, `address`; sort `id`. |
| POST, PATCH | `/officials` (presidents, technical officers) | `officials.create` / `officials.edit` | Federation form. Required: `department_id` (implied for organization-scoped users), `full_name_km`, `gender`, `phone`, `job_title`. Optional: `full_name_en` (defaults to the Khmer name), `date_of_birth`, `place_of_birth`, `current_job`, `address`, `statement`, `course_experiences`, `competition_experiences` (arrays of `{ title, organizer?, location?, start_date?, end_date?, notes? }`, up to 50). `job_title` for presidents: `federation_president`, `vice_president`, `secretary_general`; for technical officers: `international_referee`, `national_referee`, `judge`, `technical_delegate`. Inspectors and managers cannot have a job title, and a record cannot be moved between the federation roles and the other official roles. |
| GET, POST | `/officials/:id/attachments` | view, edit | List or upload attachments (multipart field `files`, up to 10 files of 10 MB: PDF, PNG, JPEG, WebP; type checked by content). |
| GET | `/officials/:id/attachments/:attId/file` | view | Download one attachment (audited). |
| DELETE | `/officials/:id/attachments/:attId` | edit | Remove an attachment and its stored file. |
| GET, POST | `/{athletes\|coaches\|officials}/:id/medals` | view, edit | Medal records `{ medal: gold/silver/bronze, competition, year, event_id?, notes? }`. Created `requesting`, or `accepted` when the creator holds the module's `approve` permission. |
| POST | `/{kind}/:id/medals/:medalId/review` | approve | `{ status: accepted\|rejected }`. |
| DELETE | `/{kind}/:id/medals/:medalId` | edit | Accepted medals can only be removed by an approver. |
| GET, POST, DELETE | `/{kind}/:id/events[/:eventId]` | view, edit | Event participation (`{ event_id }`), used by the People event filter. |

## Printable forms (contracts and individual records)

Administrators upload the official PDF forms; the system prints a member's details onto them. A form is recognised by its structure (dotted blanks, tick boxes, photo frame), so a re-typed form with the same blanks keeps working. Four form types exist for each team (`national` = ក្រុមជម្រើសជាតិ, `development` = ក្រុមកីឡាថ្នាល): `contract` and `record` (សលាកបត្រឯកត្តជន), each for `athlete` or `coach` (coaches and assistant coaches).

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/form-templates` | `forms.view` | The sixteen slots (`team`: `national`, `development`, `youth_para`, `national_para`; `doc_kind`; `person_group`) with the form in use, or `template: null`. |
| POST | `/form-templates` | `forms.manage` | Multipart: `team`, `file` (PDF, up to 20 MB). The file may hold one form or several in a row; each recognised form is cut out and stored in its slot, replacing the previous one (kept as history). Returns `{ saved: [{ id, doc_kind, person_group, team, pages, replaced }], unrecognised: [{ page, blanks, boxes }] }`. 400 when no standard form is found, or when the individual record asks for the ASEAN Para Games and `team` is not a para team (or the SEA Games and it is one; `details.games` is `para` or `sea`). |
| PATCH | `/form-templates/:id` | `forms.manage` | Contracts only: `period_start`, `period_end` (both or neither) — the training period printed on every contract of that slot. |
| GET | `/form-templates/:id/file` | `forms.view` | The blank form as uploaded. |
| GET | `/form-templates/:id/preview` | `forms.view` | Layout check: a PDF with the name of every blank printed in place, every box ticked and a stand-in photo at the size printed (`forms.photo_scale`). |
| DELETE | `/form-templates/:id` | `forms.manage` | Takes the form out of use (the file and its record are kept). |
| GET | `/{athletes\|coaches}/:id/forms` | view on the person | `{ teams, forms, missing, open }`. `teams`: whose forms this person prints: a para team they are registered to in an open season first, then the team of their level (`senior` → `national`, `development` → `development`; both when it is not set). `forms`: the forms of those teams. `open`: parts not filled in yet that will stay blank on the paper, `[{ key, km, en }]`; they do not stop printing. `missing`: the required details still empty, `[{ key, km, en }]` (see below). |
| GET | `/{athletes\|coaches}/:id/forms/:templateId` | view on the person | The filled-in PDF (inline). A form of a team that is not among the person's `teams` is refused (400), for every role. Organization-scoped users only reach their own members. A person with required details missing is refused (400, `details.missing`). Each print-out is audited as `form.print`. When a detail was too long for its blank even on two lines and was cut short, the response carries `X-Form-Shortened`: URI-encoded JSON array of the Khmer field labels. |

Athletes and coaches have a `profile` object (returned with the single record, never in lists) holding the extra details the forms ask for; send the whole object in `PATCH /{athletes|coaches}/:id`. Unknown keys are rejected. Keys: `ethnicity`, `father_name`, `father_job`, `mother_name`, `mother_job`, `email` (athletes), `birth_place` and `address` (`house`, `street`, `village`, `commune`, `district`, `province`), `blood_group` (`A`,`B`,`AB`,`O`), `height_cm`, `weight_kg`, `shoe_size`, `shirt_size`, `pants_size`, `discipline`, `best_result` (`result`, `discipline`, `competition`, `venue`), `started_year`, `club`, `national_team_year`, `has_certificates` (`yes`/`no`) and `certificates` (up to 3 of `name`, `year`, `issuer`; coaches), `education_level`, `foreign_language`, `language_level` (`none`,`weak`,`fair`,`good`,`excellent`), `occupation` (`student`,`university`,`civil_servant`,`contract_officer`,`private`,`none`) with `school` / `university` / `work` details, `marital_status` (`single`,`married`), `id_card_no`, `id_card_expiry`, `passport_no`, `passport_expiry`, `national_championship` (`year`, `discipline`, `venue`, `rank`), `sea_participated` and `sea_games` (up to 3 of `edition`, `year`, `country`, `result`), `para_participated` and `para_games` (the same for the ASEAN Para Games; printed on the para teams' record in place of the SEA Games), `intl_participated` and `international` (up to 3 of `competition`, `year`, `country`, `result`). Audit entries list which profile keys changed, not their values.

**Required details** (`backend/src/lib/requiredDetails.js`, the ones the official lists use): `phone` (registration field), `occupation`, `discipline`, `height_cm`, `shirt_size`, `shoe_size`, `id_card_no` (or the record's `national_id`; not for foreign nationals); for `student`: `school.name`, `school.province`, `school.grade`, `school.class_name`, `school.shift`, `school.academic_year`; for `university`: `university.name`, `university.province`, `university.major`, `university.year`, `university.generation`, `university.class_days`, `university.shift`, `university.academic_year`; for `civil_servant` and `contract_officer`: `work.position`, `work.office` (or `work.unit`), `work.ministry`, `work.province`; for coaches whose nationality is not `KH`: `passport_no` and `passport_expiry` (or an active passport under Documents). Saving with some still empty is allowed; printing is not.

## Person page tabs (Biography, Passport, Media Pictures, License, Medal)

| Method | Path | Permission | Description |
|---|---|---|---|
| PATCH | `/{athletes\|coaches\|officials}/:id` | edit | Biography: `nationality` and the `profile` keys `former_names`, `occupation_note`, `spouse_children`, `birth_city`, `residence`, `higher_education`, `foreign_languages`, `blood_group`, `citizenship`, `current_job`, `father_name`, `father_job`, `mother_name`, `mother_job`, `national_league`, `facebook` (a facebook.com address), `telegram` (username or phone). Send the whole profile. Officials (inspectors, managers) now have a profile too. |
| GET | `/documents?holder_type=&holder_id=&doc_type=` | `documents.view` | One person's passports or licences. |
| POST, PATCH | `/documents` | `documents.create` / `edit` | Passport: `doc_number` and `expiry_date` required, `nationality` (country code). Licence: no number needed; `school_year` (date) and `sport_id`; certificate `file` (image or PDF). |
| GET | `/documents/:id/preview` | `documents.view` | A small JPEG of an image attachment (404 for PDFs). Audited. |
| GET, POST | `/{base}/:id/media` | view, edit | Media pictures: list; upload multipart `files` (PNG / JPEG / WebP, up to 20 × 15 MB) with optional `captions` in the same order. |
| GET | `/{base}/:id/media/:mediaId/thumb\|full` | view | Preview (≤ 480 px JPEG) or the original picture. |
| DELETE | `/{base}/:id/media/:mediaId` | edit | Remove a picture. |
| POST | `/{base}/:id/media/:mediaId/use-as-photo` | edit | Copy a picture to the profile photo. |

| GET | `/{base}/:id/submissions` | view | Submitted Form: one submission per person and event (a team of a season), newest first: `{ id, year, kind: new\|renew, programme: { id, team, season }, details, status, rejection_reason, files }`. `details` are kept as they were sent for that event. |
| GET | `/{base}/:id/submissions/form` | edit | What the form starts from: `{ details, events: [{ id, team, season, submission_id }], last, suggested_id }`. `details` are the person's current ones (for a renewal); `suggested_id` is the same team in the latest season not submitted yet. |
| POST | `/{base}/:id/submissions` | edit | `{ kind: new\|renew, programme_id, details }`. Updates this person (never adds one), registers them to the event's team and records the submission: `requesting`, or `accepted` when the sender may approve. `details.marital_status` is required. `new`: boxes left empty keep what the record has; `renew`: they are cleared. Numbers may be written with Khmer digits. For an athlete, the national or development team of an open season also sets the level. |
| PUT | `/{base}/:id/submissions/:sid` | edit | Correct `{ programme_id, details }`; goes back to `requesting`. The person's record follows their latest submission only. An accepted submission is changed by approvers only. |
| PATCH | `/{base}/:id/submissions/:sid` | edit | Signed forms, multipart: add / replace them in the fields `record_athlete`, `contract_athlete_1`, `contract_athlete_2`, `record_coach`, `personal_form` (PDF or picture, up to 20 MB), or `remove` (comma list); goes back to `requesting`. |
| POST | `/{base}/:id/submissions/:sid/review` | approve | `{ status: accepted\|rejected, reason }` (reason required to reject). |
| GET | `/{base}/:id/submissions/:sid/files/:slot` | view | One signed form (audited). |
| DELETE | `/{base}/:id/submissions/:sid` | edit | Delete a submission (accepted ones: approvers only). |
| GET, POST | `/{base}/:id/tests` | view, edit | Test results: `{ sport_type, discipline, sequence_type: preparation\|pre_competition\|competition, year, phases: [{ date, result }] }`; empty phase rows are dropped. |
| PUT, DELETE | `/{base}/:id/tests/:tid` | edit | Replace or delete a test. |

All dates sent to the API must be real calendar dates (2026-02-30 is refused), including dates inside JSON such as test phases and profile dates.

Medals keep their endpoints (`/{base}/:id/medals`, see above). Images are cropped in the browser before upload (any of the pickers), so the server receives the cropped picture.

## Importing people

`imports.manage` (Super Administrator, System Administrator).

| Method | Path | Description |
|---|---|---|
| GET | `/imports/people/fields` | The fields that can be imported (`key`, Khmer and English labels) and the role keys. |
| GET | `/imports/people/template` | Excel template with the expected columns, two example rows and an instructions sheet. |
| POST | `/imports/people` | Multipart: `file` (.xlsx or .csv, up to 10 MB, up to 10,000 rows), `commit` (`false` = check only, `true` = import), `options` (JSON: `default_role`, `default_level`, `default_state`, `on_existing`: `skip`\|`update`, `create_organizations`, `create_sports`), `mapping` (JSON `{ field: column index }`; guessed from the header names when absent). Returns `headers`, `mapping`, `summary` (`create`, `update`, `skip`, `error`, `warnings`), `new_organizations`, `new_sports` and one entry per row (`line` as numbered in Excel, `status`, `role`, names, `errors`, `warnings`). With `commit=true` the import runs in one transaction (one import at a time) and adds `created`, `updated`; audited as `import.people`. When no name column is found the response has `needsMapping: true`. |

Imported people keep their source ID in `legacy_id` (unique per table); a repeated import matches on it, otherwise on Khmer name and date of birth.

## ID cards

Administrators only (`cards.view` to print, `cards.manage` for designs). A design holds the artwork of both sides and a layout: positions are fractions of the card (0–1 from its top-left corner, `y` = text baseline), text sizes are points on the printed card.

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/card-designs` | `cards.view` | Designs in use: `name`, `team`, `card_width_mm`, `card_height_mm`, `has_front`, `has_back`, `layout`, `issue_line1`, `issue_line2`, `validity_text`, `per_sheet`. |
| GET | `/card-designs/defaults` | `cards.view` | The standard layout (for "reset"). |
| POST | `/card-designs` | `cards.manage` | Multipart: `name`, `team?`, `card_width_mm?`, `card_height_mm?`, pictures `front?`, `back?` (PNG / JPEG / WebP of a single card, up to 60 MB each; stored as print-ready JPEG). |
| PATCH | `/card-designs/:id` | `cards.manage` | `name`, `team`, sizes, texts, and `layout: { front: { photo: { show, x, y, w, h }, number / sport / role / name_km / name_latin / dob / issue_line1 / issue_line2: { show, x, y, size, font: moul|siemreap|latin, color: #rrggbb, align: left|center|right, bold, prefix? }, qr: { show, x, y, w } (w 0.1–1 of the card width; x, y its top-left corner; default bottom-left 0.05, 0.785, 0.2) }, back: { validity: {…} } }`. Unknown keys are rejected. |
| PUT | `/card-designs/:id/artwork/:side` | `cards.manage` | Multipart `file`: replace the picture of `front` or `back`. |
| GET | `/card-designs/:id/artwork/:side` | `cards.view` | The stored picture (JPEG). |
| DELETE | `/card-designs/:id` | `cards.manage` | Takes the design out of use (issued numbers are kept). |
| GET | `/card-designs/:id/members?department_id=` | `cards.view` | Athletes, coaches and officials who are inspectors or managers (`kind: official`, with `role`) of the organization, with what was last printed on their card (`card_no`, `sport`, `role`, `print_count`), `needs_card` (`null`, or why an active or pending person needs a new card: `no_card`, `no_code`, `code_replaced`) and `last_number`. |
| GET | `/card-designs/:id/missing?department_id&format=xlsx|pdf` | `cards.view` | Active and pending people who still need a card of this design: `{ design, department_id, total, people: [{ kind, id, full_name_km, full_name_en, status, role, department_id, organization: [km, en], has_photo, reason, printed_at }] }`. Without `department_id`, every organization in the caller's scope. With `format`, a file, audited as `card.missing_export`. |
| POST | `/card-designs/:id/print` | `cards.view` | `{ side: front|back, flip?, marks?, issue_line1?, issue_line2?, validity_text?, items: [{ kind: athlete|coach|official, id, card_no?, sport?, role? }] }` (1–200 members) → PDF of A4 sheets. Printing the front stores each card's number and wording; card numbers must be unique within a design (400 names the clash). Printing the front also draws each person's check-in QR code (issued on first print, the same on reprints). Audited as `card.print` (fronts: `codes_issued`, how many new codes). |
| POST | `/card-designs/:id/test` | `cards.view` | `{ side, flip?, marks?, layout? }` → one sheet with stand-in details, optionally with an unsaved layout. |

All people accept either `full_name_km` + `full_name_en` or the parts `last_name_km`, `given_name_km`, `last_name_en`, `given_name_en` (full names are then stored as `<last> <given>`), and `nationality` (ISO 3166 alpha-2, default `KH`). Creating a person requires `date_of_birth`; athletes also require `level`: `senior` (ឈុតធំ) or `development` (ថ្នាល).

## Check-in — `checkin.*`

The QR code on the front of the ID card. `checkin.create` scans (Check-in staff, System Administrator, Representative); `checkin.view` reads reports (System Administrator, Representative, Inspector). Organization-scoped users only reach their own organization. Times are on the Centre's clock (`locale.timezone`).

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/checkin/today` | `checkin.create` or `checkin.view` | `{ date, timezone, meal_times: { breakfast, lunch, dinner }, current_meal }` (`current_meal` is `null` outside meal hours). |
| POST | `/checkin/scan` | `checkin.create` | `{ code, point: training|meal|dormitory, meal?: breakfast|lunch|dinner }` (without `meal`, the meal being served now). Always 200 with `result`: `ok`, `already` (meal already served today; `earlier_at`), `repeat` (training or dormitory within 5 minutes; `earlier_at`, not recorded), `unknown`, `replaced` (an old card), `inactive`, `other_organization` (no details), `no_meal`. With `person: { kind, id, full_name_km, full_name_en, status, role: [km, en], team: [km, en] or null, sport, organization, photo }` (photo: a small JPEG data URL) except for `unknown` and `other_organization`. Meals are unique per person, date and meal in the database. |
| GET | `/checkin/summary?from&to&department_id` | `checkin.view` | Default the last 7 days, at most 366. `{ from, to, department_id, days: [{ date, breakfast, lunch, dinner, training, dormitory }], people: [{ kind, id, full_name_km, full_name_en, role, organization, training_days, meals, dormitory_days, last_at }] }`. With `department_id`, everyone active or pending of it is listed, including those never scanned; without it, only people scanned. |
| GET | `/checkin/scans?from&to&department_id&point&page&pageSize` | `checkin.view` | Paginated scans, newest first, with the person and who scanned. |
| GET | `/checkin/export?format=xlsx|pdf&from&to&department_id` | `checkin.view` | The summary as a file. Audited as `checkin.export`. |
| GET | `/checkin/kitchen?date&format=xlsx|pdf` | `checkin.create` or `checkin.view` | Meals served on `date` (`YYYY-MM-DD`, default today): `{ date, meals: { breakfast, lunch, dinner, total }, organizations: [{ id, name_km, name_en, breakfast, lunch, dinner, total }], week: [7 days ending on date], average: { days, breakfast, lunch, dinner, total } }` (average of the previous 6 days that had meals); without `format` also `today`, `timezone`, `meal_times`, `current_meal` (today only). Organization-scoped users see their own organization. |
| GET | `/checkin/absences?department_id` | `checkin.view` | Active athletes who missed `checkin.absence_days` or more of their organization's training days in a row, up to yesterday: `{ min_days, athletes: [{ id, full_name_km, full_name_en, department_id, organization, missed, since, last_came, joined }] }`. A training day is a day someone of the organization was scanned at training (last 60 days); days before registration do not count. A job checks hourly and notifies each absence once (table `training_alerts`) to the organization's users and the Centre's users with `checkin.view`. |
| GET | `/checkin/codes/:kind/:id` | `cards.view` | `{ issued_at, replaced }` for `kind` `athlete|coach|official`. |
| POST | `/checkin/codes/:kind/:id/replace` | `cards.manage` | A new code for a lost card; the old card stops working at once. Audited as `checkin.code_replace`. |

Codes: `NSTC1.` + 22 base64url characters (128 random bits), stored as a SHA-256 hash for lookup and encrypted for reprints; one active code per person. Scans older than `checkin.retention_days` are deleted hourly. Deleting a person deletes their codes and scans.

## Teams per season

Team programmes: `team` is `national` (ក្រុមកីឡាជម្រើសជាតិ), `development` (ក្រុមកីឡាថ្នាល), `youth_para` (ក្រុមយុវជនពិការ) or `national_para` (ក្រុមជម្រើសជាតិជនពិការ), each for a `season` (year). `GET /people/facets` returns them as `programmes`, and `GET /people?programme_id=` filters by one.

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/{athletes,coaches,officials}/:id/teams` | `<module>.view` | The person's teams: `[{ id, team, season, added_at }]`. |
| POST | `/{athletes,coaches,officials}/:id/teams` | `<module>.edit` | `{ programme_id }`: register the person (adding twice changes nothing). Audited. |
| DELETE | `/{athletes,coaches,officials}/:id/teams/:programmeId` | `<module>.edit` | Remove the person from the team. Audited. |
| GET | `/team-programmes` | `teams.manage` | Every season's teams with the number of people registered. |
| POST | `/team-seasons` | `teams.manage` | `{ season }`: add the four teams of a new season (once per year). Athletes who are not archived join their level's team of it when it is an open season. Returns `{ season, created, athletes_added }`. Audited. |

**Automatic registration of athletes** (`backend/src/lib/teamAuto.js`): an athlete with level `senior` joins `national`, with `development` joins `development`, for the open seasons — this year's and later ones, or the latest season when this year's has not been added. It happens on `POST /athletes`, on `PATCH /athletes/:id` when `level` changes (they leave the old level's team of those seasons), on import, and on `POST /team-seasons`. Recorded as `athlete.team_add` / `athlete.team_remove` with `automatic: true`. Archived athletes are left alone, and a manual removal sticks until the level changes.

## Official lists (បញ្ជីរាយនាម)

The Centre's Excel workbook of a team programme of a season (`programme_id`, see **Teams per season**): the people registered to it (active and pending) of one organization, or of all of them for administrators (then the Centre's letterhead and a sport column). Sheets (`sheet`): `main`, `records` (athletes with `profile.record`; its form shows every athlete), `students`, `university`, `civil` (by `profile.occupation`), `bank`, `foreign` (coaches whose nationality is not `KH`). Viewing and downloading need `athletes.export` and `coaches.export`; filling in and uploading also `athletes.edit` and `coaches.edit`, and are refused after the deadline except for `lists.manage`. Organization Representatives always get their own organization. The ACLEDA sheet and bank book scans are only for users with the edit permissions.

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/official-lists/preview?programme_id=&department_id=` | view | `{ organization, programme, season: { deadline, locked, days_left, extended, dev_min_age, dev_max_age }, total, pending, can_edit, is_admin, sheets: [{ key, name, count, women, missing_account? }], bank_proofs, age_alerts, submission }`. |
| GET | `/official-lists/export?programme_id=&department_id=` | view | The `.xlsx` workbook. Audited. |
| GET | `/official-lists/sheet?programme_id=&department_id=&sheet=` | view | `{ fields: [{ key, km, en, type, options?, max? }], rows: [{ kind, id, names, role, sport, date_of_birth, values, derived?, age_alert, bank_proof? }], editable, season }`. |
| PUT | `/official-lists/sheet` | edit | `{ programme_id, department_id?, sheet, rows: [{ kind, id, values: { field: value } }] }`: only the sheet's fields; all rows or none. Invalid cells → 400 with `fields["athlete:12.height_cm"]`. Audited (people and fields, never values). |
| POST | `/official-lists/bank-proofs` | edit | Multipart `programme_id`, `kind`, `id`, `file` (PDF / PNG / JPEG / WebP, 10 MB). Replaces the earlier scan; back to `requesting`. |
| GET | `/official-lists/bank-proofs/:id/file` | edit or `lists.manage` | The scan. Audited. |
| POST | `/official-lists/bank-proofs/:id/review` | `lists.manage` | `{ decision: verified|rejected, reason? }` (reason needed to reject; the uploader is notified). |
| GET | `/official-lists/submissions?programme_id=` | view | Organizations with people on the team or an upload, with their current signed list. |
| POST | `/official-lists/submissions` | edit | Multipart `programme_id`, `department_id` (administrators), `file` (20 MB). Earlier uploads are kept as history; administrators are notified. |
| GET | `/official-lists/submissions/:id/file` | view (own organization) | The signed list. Audited. |
| POST | `/official-lists/submissions/:id/review` | `lists.manage` | `{ decision: verified|returned, reason? }` on the current upload; the organization is notified. |
| GET / PUT | `/official-lists/seasons/:season` | `lists.manage` | `{ deadline, dev_min_age, dev_max_age }` and the extensions. Changing the deadline resets its reminders. |
| PUT | `/official-lists/seasons/:season/extensions/:departmentId` | `lists.manage` | `{ deadline }` (or `null` to remove). The organization is notified. |
| GET / PUT | `/official-lists/settings` | view / `lists.manage` | `{ title_national, title_international }`: the column headings that change every year. |

Reminders: the server checks every 10 minutes and notifies an organization's accounts 7 days and 1 day before its deadline, once each. Age check: registering an athlete to a development team outside the season's age range (on 1 January) notifies the holders of `lists.manage`.

The profile fields written by the forms include `school.class_name`, `school.shift` (`morning` / `evening` / `full_time`), `school.sector` (`public` / `private`), `university.province` / `generation` / `class_days` (`weekday` / `weekend`) / `shift` / `sector`, `work.province` / `office` / `department` / `general_department`, `record`, `engagement` (`agreement` / `volunteer`), `bank_account`, `list_international` and `list_notes.<sheet>`. The bank account is stored encrypted (AES-256-GCM).

## ASEAN University Games — `athletes.view`

| Method | Path | Notes |
|---|---|---|
| GET | `/api/university-games` | Athletes of age per organization and per age. `?department_ids=1,2,3` chooses organizations (rows for exactly those, even with no athletes, plus `selected` totals); without it, every organization with athletes is listed and `selected` is `null`. `all` is always the total of every organization in the user's scope. `?format=xlsx` returns the workbook (needs `athletes.export`; audited as `university_games.export`). |
| GET | `/api/university-games/settings` | `name_km`, `name_en`, `age_on`, `min_age`, `max_age`, and the derived `born_from` / `born_to`. |
| PUT | `/api/university-games/settings` | `settings.manage`. Same fields; `min_age` ≤ `max_age`, each 10–60. Audited as `university_games.settings`. |

Each row and total has `ages` (`{ "18": { "m", "f", "t" } }`), `eligible` and `students` (`{ m, f, t }`, students = occupation `university`), `younger`, `older`, `no_dob` and `total`. Counted athletes: status `active` or `pending`. Age is whole years on `age_on`. Defaults: 18–27 on 2028-12-31.

## Licences and passports — `documents.*`

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/documents` | view | Filters: `q`, `doc_type` (`license`/`passport`), `holder_type` (`athlete`/`coach`/`official`), `verification` (`requesting`/`verified`/`rejected`), `validity` (`valid`/`expiring`/`expired`/`revoked`/`no_expiry`), `department_id`, `expires_from`, `expires_to`. |
| GET | `/documents/summary` | view | Counts by type and status. "Expiring" uses the `notifications.document_expiry_days` setting. |
| GET | `/documents/export` | export | `format=xlsx\|pdf`. |
| POST | `/documents` | create | Multipart: `holder_type`, `holder_id`, `doc_type`, `doc_number`, `issuing_authority`, `issue_date`, `expiry_date`, `notes`, optional `file` (PDF/PNG/JPEG/WebP, up to 10 MB; the type is checked from the file content). |
| PATCH | `/documents/:id` | edit | Multipart. Can replace the file and set `status: active\|revoked`. |
| GET | `/documents/:id` | view | Details. |
| POST | `/documents/:id/verify` | approve | `{ verification: verified\|rejected, reason }` (reason required to reject). Documents created by users without `documents.approve` start as `requesting`. |
| GET | `/documents/:id/file` | view | Streams the private file (`?download=1` to save it). Audited as `document.access`. |
| DELETE | `/documents/:id` | delete | Deletes the record and its file. |

## Events and notifications

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/events?start=&end=` | events.view | Calendar feed (ISO dates). Filters: `category`, `department_id`. |
| GET | `/events/list` | events.view | Paginated; `upcoming=1`. |
| GET | `/events/:id` | events.view | Includes participants. |
| POST | `/events` | events.create | `{ title, description, category, location, start_at, end_at, all_day, department_id, reminder_minutes, participant_ids[], notify }`. Notifies participants and the department's manager and administrator. |
| PATCH | `/events/:id` | events.edit | Allowed for the creator, the creator's department, or `events.manage`. |
| DELETE | `/events/:id` | events.delete | Participants of future events are notified. |
| GET | `/notifications` | signed in | The caller's own notifications, with an `unread` count. |
| POST | `/notifications/:id/read`, `/notifications/read-all` | signed in | Marks notifications as read. |

A background job checks every minute and sends due event reminders.

## Reports — `reports.view` (and `reports.export` for files)

| Method | Path | Description |
| --- | --- | --- |
| GET | `/reports` | Available reports for the caller. |
| GET | `/reports/:type` | Types: `users`, `departments`, `athletes`, `coaches`, `gender`, `growth`, `licenses`, `passports`, `events`. Query: `from`, `to`, `department_id`, `format=json\|xlsx\|pdf`. Each report also requires `view` on its underlying module. |

## Audit log — `audit.*`

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/audit` | view | Filters: `q`, `user_id`, `module`, `action`, `outcome`, `from`, `to`, `record_type`, `record_id`. Newest first. |
| GET | `/audit/facets` | view | Distinct modules and actions. |
| GET | `/audit/verify` | view | Recomputes the hash chain: `{ valid, checked, brokenAt? }`. |
| GET | `/audit/export` | export | `format=xlsx\|pdf`. |

There are no endpoints that modify or delete audit entries. The database rejects `UPDATE`, `DELETE` and `TRUNCATE` on the table.

## Settings — `settings.*`

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/settings` | view | Sensitive values are reported only as `isSet`. |
| PUT | `/settings` | manage | `{ "<key>": value, ... }`, each value validated by type and range. Sensitive keys (the SMTP password) are Super-Administrator-only, stored encrypted, and never logged. |
| POST, DELETE | `/settings/logo` | manage | Upload the institution logo (multipart `logo`, up to 2 MB), or restore the default crest. |
| GET | `/settings/backups` | view | Lists encrypted backup files when the backup volume is mounted. |

Settings keys:

- Institution: `institution.name_km`, `institution.name_en`, `site.title_km`, `site.title_en`.
- Language and locale: `i18n.enabled_languages`, `i18n.default_language`, `locale.timezone`, `locale.date_format`.
- Passwords: `password.min_length`, `password.require_upper`, `password.require_lower`, `password.require_digit`, `password.require_symbol`, `password.history_count`, `password.max_age_days`.
- Lockout and sessions: `lockout.threshold`, `lockout.minutes`, `session.idle_minutes`, `session.max_hours`.
- Notifications: `notifications.event_created`, `notifications.event_reminders`, `notifications.document_expiry_days`, `notifications.email_enabled`.
- E-mail (SMTP): `smtp.host`, `smtp.port`, `smtp.secure`, `smtp.username`, `smtp.password`, `smtp.from`. When enabled, every in-app notification is also e-mailed (best effort; failures are logged).
- Backups: `backup.enabled`, `backup.retention_days` (read by the backup container before each run; the schedule and passphrase are deployment environment variables).
- Maintenance: `maintenance.enabled`, `maintenance.message`.
- Printable forms: `forms.photo_scale` (100–150, default 115): the member's photo in % of the form's photo frame; the whole photo is printed (never cropped), centred across the frame with its bottom edge on the frame's, growing upward and to both sides; the form's empty frame is covered and a frame line follows the photo's shape.
- Check-in: `checkin.breakfast`, `checkin.lunch`, `checkin.dinner` (`HH:MM-HH:MM`, 24-hour, start before end), `checkin.absence_days` (0–30, default 3; 0 = no missed-training warnings), `checkin.retention_days` (30–3650, default 730).

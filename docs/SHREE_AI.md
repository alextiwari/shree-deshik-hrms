# Shree AI – audit and phase 1 (branch `feature/shree-ai`)

Not on `main` yet: nothing here is live until the owner approves the merge.

## 1. Audit of what already existed (before this branch)

| Area | State | Where |
|---|---|---|
| Chat + voice on website | Done: type or mic (Chrome/Edge), speaks answers, Ctrl+J | `admin-web/components/Shree.tsx` |
| Chat + voice in app | Done: phone speech-to-text and free TTS, "Hello Shree" wake word, voice choice | `android-app/lib/screens/shree.dart`, `core/voice.dart` |
| Desktop (Tauri) | Same website inside the desktop app, so the same Shree | `windows-app` |
| Understanding | Rules first (Hindi / Hinglish / English / some Gujarati words), free | `assistant.ts`, `shree-actions.ts` |
| Optional AI | Google Gemini (free plan), key encrypted on the server, daily limit, masks Aadhaar/PAN/bank/phone/email before sending | `shree-ai.ts`, `core/redact.ts` |
| Change commands | Leave, WFH, permission, approvals, expense, advance, material: preview + "yes", the phone then calls the API itself | `shree-actions.ts` |
| Gaps found | 1) "X ko task do" and "meeting lagao" were done **at once without asking**. 2) The "yes" was only on the phone/website, the server did not know what was approved (no expiry, no one-time use, no record). 3) No saved chats / no memory of the project. 4) Business questions (sales today, dues, units, sales team) were not answered. 5) "Pending leave requests dikhao" was taken as a leave application. |

## 2. Done in phase 1

- **Central approval** (`backend/src/modules/shree-core.ts`, table `ai_action_requests`): every change Shree prepares is stored with the person, the exact body (hash) and 10 minutes validity. Approve = `POST /api/assistant/actions/:id/approve`: only the same person, only once (atomic), refused if expired / cancelled / changed. The server then calls its own normal API **with the person's own login**, so all rights and approval chains are checked again at that moment. Result and error stored; audit log `shree.action.done / failed / cancelled`. Shree may only prepare calls to an allow-list of API paths (`/me/...`, `/approvals/:id/decide`, `/tasks`, `/meetings`, `/material-requests`); auth, roles, users, settings, backups, sales reset are blocked.
- Task and meeting commands now also wait for approval (preview: who, what, when, priority).
- **Read tools** (`shree-tools.ts`, allow-list, fixed SQL, rights checked): `business_today`, `pending_payments`, `available_units`, `absent_today`, `pending_leave`, `sales_performance`. Gemini can only pick one of these names; it never writes SQL.
- **Saved chats + memory** (`ai_conversations`, `ai_messages`): per person only. The chat remembers the last project, so "इसमें pending payments भी दिखाओ" uses the project asked before. Search, archive, delete.
- Website and app Shree use the new approval when the server offers it (older app versions keep working).

## 3. New API

| Method | Path | What |
|---|---|---|
| POST | `/api/assistant/ask` | `{ text, lang?, save?, conversation_id? }` → `{ reply, intent, confirm?: { action_id, expires_at, … }, conversation_id }` |
| POST | `/api/assistant/actions/:id/approve` | Do the prepared change → `{ ok, status, error, result, success }` |
| POST | `/api/assistant/actions/:id/cancel` | Cancel it |
| GET | `/api/assistant/actions` | My last 100 Shree actions with status |
| GET | `/api/assistant/conversations?q=&archived=` | My chats (search) |
| GET | `/api/assistant/conversations/:id` | One chat with messages |
| POST | `/api/assistant/conversations/:id/archive` | `{ archived }` |
| DELETE | `/api/assistant/conversations/:id` | Delete my chat |

## 4. Database

Migration `057_shree_ai_core.sql` adds 3 new tables only. Rollback: `DROP TABLE ai_action_requests, ai_messages, ai_conversations;` (no existing table is touched).

## 5. Tests

`tests/e2e/shree-core.test.mjs` (approval: not before approval, other person refused, one time only, cancel, expired, changed body refused, normal rights still apply; tools by rights in Hindi / English / Hinglish; remembered project; private chats). Workflow test updated: task via Shree is made only after approval. Full suite 162/162 locally.

## 6. Next phases (not done yet)

Chat history screen (website + app), more read tools (project progress, stock, collections by month, forecasts with stated assumptions), reports to PDF/Excel from chat, document reading (drafts only, approval before saving), WhatsApp drafts (preview + approval; sending only through the official API if connected), daily briefing, anomaly checks (evidence only, no accusations), Developer AI (reads System errors, prepares reports; code changes only on a branch with approval). Multi-provider (Groq / OpenRouter free tiers) only after the owner decides what company data may go to an outside AI.

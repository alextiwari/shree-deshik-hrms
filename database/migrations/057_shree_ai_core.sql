-- Shree AI core: saved conversations (per user, never shared) and the central approval of every change Shree prepares.
-- New tables only; nothing existing is changed. To roll back: DROP TABLE ai_action_requests, ai_messages, ai_conversations.
CREATE TABLE IF NOT EXISTS ai_conversations (
  id bigserial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  title text NOT NULL DEFAULT 'New chat',
  context jsonb NOT NULL DEFAULT '{}'::jsonb,          -- remembered project / module / last tool for follow-up questions
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_conversations_user_idx ON ai_conversations(user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS ai_messages (
  id bigserial PRIMARY KEY,
  conversation_id bigint NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user','shree')),
  text text NOT NULL,
  intent text, meta jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_messages_conv_idx ON ai_messages(conversation_id, id);
CREATE TABLE IF NOT EXISTS ai_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id integer NOT NULL REFERENCES users(id),
  conversation_id bigint REFERENCES ai_conversations(id) ON DELETE SET NULL,
  intent text,
  method text NOT NULL CHECK (method IN ('POST','PATCH','PUT')),
  path text NOT NULL,
  body jsonb NOT NULL DEFAULT '{}'::jsonb,
  body_hash text NOT NULL,
  summary text NOT NULL,
  success_text text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','executing','done','failed','cancelled','expired')),
  expires_at timestamptz NOT NULL,
  decided_at timestamptz, finished_at timestamptz,
  result jsonb, error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_action_requests_user_idx ON ai_action_requests(user_id, created_at DESC);

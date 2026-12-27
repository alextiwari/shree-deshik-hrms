-- 067 Department agents (owner, Dec 2026): each department's agent looks for empty details every day and asks for them
-- one by one (pop-up on the website, Shree chat on website and app). The answer is written into the right record.
-- Who is asked is a setting (system_settings key 'data_agents'); Admin and Super Admin by default.
CREATE TABLE IF NOT EXISTS agent_questions (
  id          BIGSERIAL PRIMARY KEY,
  agent       TEXT NOT NULL,                 -- hr | projects | sales | postsales | accounts | society
  rule        TEXT NOT NULL,                 -- e.g. hr.dob
  entity_id   BIGINT NOT NULL,               -- id of the employee / project / unit / booking / receipt
  who         TEXT,                          -- the record in words (name, unit, project)
  status      TEXT NOT NULL DEFAULT 'open',  -- open | answered | skipped | filled (someone filled it elsewhere)
  answer      TEXT,
  answered_by INT,
  answered_at TIMESTAMPTZ,
  skip_until  DATE,
  last_asked_by INT,
  last_asked_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS agent_questions_open_uq ON agent_questions(rule, entity_id) WHERE status IN ('open', 'skipped');
CREATE INDEX IF NOT EXISTS agent_questions_agent_idx ON agent_questions(agent, status);

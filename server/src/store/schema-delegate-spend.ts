// Keep dated charges even when a worker's transcript moves to an archive.
export const DELEGATE_SPEND = `
CREATE TABLE delegate_spend (
  caller_id TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  charged_at TIMESTAMPTZ NOT NULL,
  usd DOUBLE PRECISION NOT NULL
);
CREATE INDEX delegate_spend_recent ON delegate_spend(caller_id, charged_at);

INSERT INTO delegate_spend (caller_id, charged_at, usd)
SELECT t.delegated_by, c.created_at::timestamptz, c.usd
FROM task t JOIN (
  SELECT task_id, created_at, turn_usd AS usd FROM task_message
    WHERE event = 'turn.ended' AND kind = 'sdk' AND turn_usd > 0
  UNION ALL SELECT task_id, created_at, cost_usd FROM task_side_chat_cost WHERE cost_usd > 0
  UNION ALL SELECT task_id, created_at, cost_usd FROM task_second_opinion WHERE cost_usd > 0
) c ON c.task_id = t.id
WHERE t.delegated_by IS NOT NULL AND c.created_at::timestamptz >= now() - interval '24 hours';

CREATE FUNCTION delegate_charged() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO delegate_spend VALUES (NEW.delegated_by, clock_timestamp(), NEW.cost_usd - OLD.cost_usd);
  DELETE FROM delegate_spend WHERE caller_id = NEW.delegated_by AND charged_at < now() - interval '24 hours';
  RETURN NULL;
END $$;
CREATE TRIGGER delegate_charge AFTER UPDATE OF cost_usd ON task
FOR EACH ROW WHEN (NEW.delegated_by IS NOT NULL AND NEW.cost_usd > OLD.cost_usd)
EXECUTE FUNCTION delegate_charged();
`

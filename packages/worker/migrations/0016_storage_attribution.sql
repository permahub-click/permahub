-- Derive quota ownership from the existing foreign-key ownership chain. A
-- generation contributes each registered path once, regardless of how many
-- releases, channels or active pointers reference it. No physical deduplication
-- or retention policy is inferred from a shared locator or content digest.
CREATE VIEW storage_byte_attribution AS
SELECT 'generation' AS source_kind, g.id AS source_id, g.account_id,
       p.workspace_id, r.project_id, g.resource_id, g.state,
       COALESCE(SUM(c.size),0) AS bytes
FROM product_generations g
JOIN product_resources r ON r.id=g.resource_id AND r.account_id=g.account_id
JOIN projects p ON p.id=r.project_id AND p.account_id=r.account_id
LEFT JOIN product_generation_contents c ON c.generation_id=g.id
WHERE g.state IN ('preparing','verified')
GROUP BY g.id, g.account_id, p.workspace_id, r.project_id, g.resource_id, g.state
UNION ALL
-- Backup admission already records the exact scoped document size. Count that
-- document, not the external artifacts referenced by its manifest. Attempted
-- publication retains attribution until its outcome is known, even on failure.
-- Commands identify the signing actor; the job/release chain owns these bytes.
SELECT 'forge-backup', j.command_id, j.account_id,
       p.workspace_id, r.project_id, f.app_id,
       CASE WHEN j.phase='verified' THEN 'verified' ELSE 'preparing' END,
       j.size
FROM forge_backup_jobs j
JOIN commands c ON c.id=j.command_id
JOIN forge_releases f ON f.id=j.release_id AND f.account_id=j.account_id
JOIN product_resources r ON r.id=f.app_id AND r.account_id=f.account_id
JOIN projects p ON p.id=r.project_id AND p.account_id=r.account_id
WHERE j.phase IN ('attempted','verified') OR c.status IN ('accepted','running')
UNION ALL
-- A renewal reserves owned bytes before publication and may publish successfully
-- even if its final active-pointer CAS loses. Keep that responsibility visible;
-- once the generation is registered, its contents replace this provisional row.
SELECT 'renewal', j.generation_id, g.account_id,
       p.workspace_id, r.project_id, g.resource_id, 'preparing',
       CASE WHEN v.state='settled' THEN v.consumed ELSE v.amount END
FROM storage_renewal_jobs j
JOIN product_generations g ON g.id=j.source_generation_id
JOIN product_resources r ON r.id=g.resource_id AND r.account_id=g.account_id
JOIN projects p ON p.id=r.project_id AND p.account_id=r.account_id
JOIN commands c ON c.id=j.generation_id
JOIN reservations v ON v.command_id=c.id AND v.account_id=g.account_id
  AND v.meter='storage_bytes' AND v.window='irys-devnet'
WHERE j.state IN ('publishing','outcome_unknown') AND v.state IN ('held','settled')
  AND NOT EXISTS(SELECT 1 FROM product_generations n WHERE n.id=j.generation_id);

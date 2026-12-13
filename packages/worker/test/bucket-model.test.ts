import { env, runInDurableObject } from 'cloudflare:test';
import { expect, it } from 'vitest';

it('migrates empty and nested buckets to one Git identity each without changing transport names or ACLs', async () => {
  const stub = env.REPOS.get(env.REPOS.idFromName(`bucket-model-${crypto.randomUUID()}`));
  await runInDurableObject(stub, async (_instance, state) => {
    const sql = state.storage.sql;
    const migration = env.TEST_MIGRATIONS.find((m: D1Migration) => m.name === '0024_bucket_is_repository.sql')!;
    for (const item of env.TEST_MIGRATIONS) {
      if (item.name === migration.name) break;
      for (const query of item.queries) sql.exec(query);
    }
    sql.exec("INSERT INTO accounts VALUES('a','active',1,1),('viewer','active',1,1)");
    sql.exec("INSERT INTO workspaces VALUES('w','a','Team','active',1,1)");
    sql.exec("INSERT INTO projects VALUES('p','a','w','code','bucket','active',1,1)");
    sql.exec("INSERT INTO product_resources VALUES('empty','a','p','bucket','Empty',1,1),('nested','a','p','bucket','Archive',3,1),('collision','a','p','bucket','two',1,1)");
    sql.exec("UPDATE bucket_access SET scope='standalone',workspace_id=NULL WHERE bucket_id='nested'");
    sql.exec("INSERT INTO access_members VALUES('bucket','nested','viewer','viewer',1,4,NULL)");
    sql.exec("INSERT INTO resource_deletions VALUES('bucket','nested','deletion',1,86401,'a','a','deleted',1,NULL)");
    sql.exec("INSERT INTO bucket_restore_locks VALUES('nested',100)");
    sql.exec("INSERT INTO bucket_repositories VALUES('r1','a','nested','one','private','trunk','legacy-do',2,1),('r2','a','nested','two','public','main','legacy-do',3,2)");
    for (const query of migration.queries) sql.exec(query);
    const git = sql.exec<{ bucket_id: string; name: string; visibility: string; default_branch: string; version: number }>('SELECT * FROM bucket_git ORDER BY name').toArray();
    expect(git).toHaveLength(4);
    expect(new Set(git.map(row => row.bucket_id)).size).toBe(4);
    expect(git.find(row => row.name === 'one')).toMatchObject({ bucket_id: 'nested', visibility: 'private', default_branch: 'trunk', version: 2 });
    const split = git.find(row => row.name === 'two')!;
    expect(split).toMatchObject({ visibility: 'public', default_branch: 'main', version: 3 });
    expect(sql.exec('SELECT scope,owner_account_id,workspace_id FROM bucket_access WHERE bucket_id=?', split.bucket_id).one()).toMatchObject({ scope: 'standalone', owner_account_id: 'a', workspace_id: null });
    expect(sql.exec('SELECT role,version FROM access_members WHERE resource_id=?', split.bucket_id).one()).toMatchObject({ role: 'viewer', version: 4 });
    expect(sql.exec('SELECT status,restore_until FROM resource_deletions WHERE resource_id=?', split.bucket_id).one()).toMatchObject({ status: 'deleted', restore_until: 86401 });
    expect(sql.exec('SELECT locked_until FROM bucket_restore_locks WHERE bucket_id=?', split.bucket_id).one()).toMatchObject({ locked_until: 100 });
    expect(sql.exec('SELECT name FROM product_resources WHERE id=?', split.bucket_id).one().name).toMatch(/^two-/);
    expect(git.filter(row => !['one', 'two'].includes(row.name)).every(row => row.visibility === 'private')).toBe(true);
    expect(() => sql.exec("INSERT INTO bucket_git VALUES('extra','a','empty','extra','public','main','legacy-do',1,1)")).toThrow();
    expect(sql.exec('PRAGMA foreign_key_check').toArray()).toEqual([]);
  });
});

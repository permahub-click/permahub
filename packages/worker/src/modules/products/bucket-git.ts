/** One immutable Git transport identity per bucket. Human URLs use the bucket
 * name; the legacy owner/name keeps existing objects and refs in their DO. */
export function initializeBucketGit(db: D1DatabaseSession, bucket: string, account: string, createdAt: number) {
  return db
    .prepare("INSERT INTO bucket_git VALUES(?,?,?,?,'private','main','legacy-do',1,?)")
    .bind(bucket, account, bucket, `b-${bucket}`, createdAt);
}

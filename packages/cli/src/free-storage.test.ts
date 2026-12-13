import { test, expect } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { initKeys, loadKey } from './keys';
import { freeStorageOptions } from './free-storage';
import { readUploadKey } from '../../providers/src/uploader';
test('Free uploads use a zero-spend default and unlock the dedicated encrypted signer locally', async () => {
  const oldHome=process.env.HOME, oldPass=process.env.PERMAHUB_KEY_PASSPHRASE, oldConfig=process.env.PERMAHUB_IRYS_CONFIG;
  const directory=await mkdtemp('/tmp/permahub-free-key-');
  try {
    process.env.HOME=directory;process.env.PERMAHUB_KEY_PASSPHRASE='isolated fixture only';delete process.env.PERMAHUB_IRYS_CONFIG;
    await initKeys();
    const options=freeStorageOptions(), config=options.configuration!;
    expect(config.policy.max_price_atomic).toBe('0');expect(config.policy.max_bytes).toBe(95_000);
    expect(await readUploadKey(config.upload_key_file, options.unlockUploadKey)).toEqual(await loadKey('upload-key.json'));
    await expect(options.unlockUploadKey!(`${directory}/.permahub/key.json`)).rejects.toThrow();
  } finally {
    for(const [name,value] of [['HOME',oldHome],['PERMAHUB_KEY_PASSPHRASE',oldPass],['PERMAHUB_IRYS_CONFIG',oldConfig]] as const) {if(value===undefined)delete process.env[name];else process.env[name]=value;}
    await rm(directory,{recursive:true,force:true});
  }
},30_000);

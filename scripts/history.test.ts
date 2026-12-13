import { test, expect } from 'bun:test';
import fc from 'fast-check';
import { uploadChunksDeduplicated } from '../packages/cli/src/upload';
import { displayLogPage } from '../apps/web/src/scripts/log-viewer';
import { NAME_RE, REPOSITORY_INPUT_PATTERN } from '../packages/shared/src/index';

test('HB-026 repeated bytes preserve every manifest position under asynchronous resolution', async () => {
  await fc.assert(fc.asyncProperty(fc.array(fc.integer({min:0,max:8}),{minLength:1,maxLength:64}),async ids=>{
    const calls:number[]=[];
    const output=await uploadChunksDeduplicated(ids.map(id=>Uint8Array.of(id,id+1)),async chunk=>{
      const id=chunk[0]!;
      calls.push(id);
      for(let i=0;i<id;i++) await Promise.resolve();
      return 'fixture-'+id;
    });
    expect(output).toEqual(ids.map(id=>'fixture-'+id));
    expect(calls.length).toBe(new Set(ids).size);
  }),{numRuns:100,seed:2605});
});

test('HB-030 log presentation is invariant to transport chunk boundaries within a page',()=>{
  const line='start\nTOKEN=fixtureValue\nAuthorization: Bearer fixtureValue\nend';
  const render=(chunks:string[])=>displayLogPage({state:'available',chunks:chunks.map(text=>({text}))}).text;
  const reference=render([line]);
  expect(reference).not.toContain('fixtureValue');
  expect(reference).toContain('end');
  fc.assert(fc.property(fc.array(fc.integer({min:0,max:line.length}),{maxLength:40}),cuts=>{
    const positions=[0,...cuts.sort((a,b)=>a-b),line.length];
    expect(render(positions.slice(1).map((end,i)=>line.slice(positions[i],end)))).toEqual(reference);
  }),{numRuns:100,seed:3005});
});

test('PH-GIT-007 both clients agree with the ASCII repository grammar',()=>{
  const html=new RegExp('^(?:'+REPOSITORY_INPUT_PATTERN+')$','v');
  fc.assert(fc.property(fc.oneof(fc.string({maxLength:80}),fc.array(fc.constantFrom('a','z','0','-'),{maxLength:80}).map(s=>s.join(''))),name=>{
    const valid=name.length>=1 && name.length<=63 && !name.startsWith('-') && !name.endsWith('-') &&
      [...name].every(c=>'abcdefghijklmnopqrstuvwxyz0123456789-'.includes(c));
    expect(NAME_RE.test(name)).toBe(valid);
    expect(html.test(name)).toBe(valid);
  }),{numRuns:400,seed:7005});
});

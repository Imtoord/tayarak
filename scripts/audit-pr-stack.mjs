// Offline structural audit. No checkout, merge, fetch, database or network operation.
// merge-tree writes temporary Git objects; branch refs, index and worktree are unchanged.
import {readFileSync} from 'node:fs';
import {execFileSync,spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024}).trim();
if(process.argv.length!==3)throw new Error('Usage: node scripts/audit-pr-stack.mjs <snapshot.json>');
const data=JSON.parse(readFileSync(process.argv[2],'utf8'));
assert.match(data.main,/^[a-f0-9]{40}$/);
assert.ok(Array.isArray(data.prs)&&data.prs.length>0,'Nonempty ordered PR snapshot required');
const refs=git('show-ref'),status=git('status','--porcelain'),rows=[];
for(let i=0;i<data.prs.length;i++){
 const p=data.prs[i];assert.ok(Number.isSafeInteger(p.number)&&p.number>0);assert.ok(!i||p.number>data.prs[i-1].number,'Ascending PR order required');for(const sha of[p.base_sha,p.head_sha])assert.match(sha,/^[a-f0-9]{40}$/);
 const common=git('merge-base',p.base_sha,p.head_sha),files=git('diff','--name-status',common,p.head_sha).split('\n').filter(Boolean).map(x=>{const[s,...parts]=x.split('\t');return{status:s,path:parts.at(-1)};});
 const merged=spawnSync('git',['merge-tree','--write-tree',p.base_sha,p.head_sha],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024});
 assert.ok([0,1].includes(merged.status),'merge-tree failed '+p.number);
 const tree=merged.stdout.split('\n')[0],headTree=git('rev-parse',p.head_sha+'^{tree}');
 const changedMigrations=files.filter(f=>f.path.startsWith('apps/api/prisma/migrations/')&&f.path.endsWith('/migration.sql')).map(f=>{
  if(f.status==='A')return{...f,kind:'new-forward-file'};
  const before=execFileSync('git',['show',common+':'+f.path],{encoding:'utf8',windowsHide:true}),after=execFileSync('git',['show',p.head_sha+':'+f.path],{encoding:'utf8',windowsHide:true});
  return{...f,kind:before.replace(/\r\n/g,'\n')===after.replace(/\r\n/g,'\n')?'line-ending-only-existing-file-change':'existing-file-semantic-change'};
 });
 rows.push({...p,common,baseIsAncestor:common===p.base_sha,expectedPreviousBase:p.base===(i?data.prs[i-1].head:'main'),expectedPreviousSha:p.base_sha===(i?data.prs[i-1].head_sha:data.main),files,changedMigrations,mergeTreeStatus:merged.status,mergedTreeEqualsHead:tree===headTree,conflictOutput:merged.status?merged.stdout.slice(0,3000):null});
}
assert.equal(git('show-ref'),refs,'No refs may change during this dry-run');assert.equal(git('status','--porcelain'),status,'No worktree/index change allowed');
const result={stage:'Read-only dependency/conflict/migration-file audit; code/security review separate',main:data.main,rows};
console.log(JSON.stringify(result,null,2));
if(rows.some(r=>!r.expectedPreviousBase||!r.expectedPreviousSha||r.mergeTreeStatus!==0||!r.mergedTreeEqualsHead))process.exitCode=1;

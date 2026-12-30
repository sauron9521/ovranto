import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const image = process.argv[2] ?? 'ovranto-trainer:pilot';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const network = 'gym-trainer-smoke-' + randomUUID();
const ids = [];
// Synthetic HTTP fixture: transport and UI gates, not real NestJS authorization.
const fixture = String.raw`
const http = require('node:http');
const trainerId='00000000-0000-4000-8000-000000000010';
const athleteId='00000000-0000-4000-8000-000000000011';
const foreignId='00000000-0000-4000-8000-000000000012';
const trainerSessions=['trainer','identity-outage','identity-malformed','foreign-owner','athlete-mismatch','foreign-program','colliding-program-version','other-trainer','legacy-identity','identity-401','identity-403','identity-404','identity-429','identity-next-429','chooser-ok','chooser-mismatch','chooser-program-outage','detail-foreign-owner','assignment-history-ok','assignment-active-collision','assignment-version-collision','assignment-title-conflict','program-detail-header','program-detail-foreign','program-detail-bad-header','cap-list-primary','cap-list-other','cap-list-foreign','cap-list-malformed','cap-list-next-429','cap-list-chooser-mismatch','cap-list-revoked-list','cap-template-primary','cap-template-malformed','cap-template-foreign','cap-template-denied'];
let next429Reads=0;
let nextCapability429Reads=0;
http.createServer((req,res)=>{
  const send=(status,body,headers={})=>{
    res.writeHead(status,{'content-type':'application/json','cache-control':'no-store',...headers});
    res.end(JSON.stringify(body));
  };
  const path=new URL(req.url,'http://fixture').pathname;
  if(path==='/auth/login'&&req.method==='POST'){
    let body='';
    req.on('data',c=>body+=c);
    req.on('end',()=>{
      if(!req.headers.origin || JSON.parse(body).email!=='fixture@example.test')
        return send(403,{denied:true});
      send(200,{ok:true},{'set-cookie':['pilot_session=trainer; Path=/; HttpOnly; SameSite=Lax; Secure','pilot_second=fixture; Path=/; HttpOnly; Secure']});
    });
    return;
  }
  const session=(req.headers.cookie||'').match(/(?:^|;\s*)pilot_session=([^;]+)/)?.[1];
  if(!session)return send(401,{denied:true});
  if(path==='/users/me/capabilities'||path==='/v1/users/me/capabilities'){
    if(session==='malformed')return send(200,{trainer:'true'});
    if(session==='outage')return send(503,{denied:true});
    if(session.startsWith('cap-list-')){
      console.log('capability-read:'+session+':'+path);
      if(session==='cap-list-next-429'&&++nextCapability429Reads>1)return send(429,{denied:true},{'retry-after':'60'});
      return send(200,{athlete:true,trainer:true,admin:false},{'x-ovranto-account-id':session==='cap-list-malformed'?'invalid':session==='cap-list-other'?foreignId:trainerId});
    }
    if(session.startsWith('cap-template-')){
      console.log('capability-read:'+session+':'+path);
      return send(200,{athlete:true,trainer:true,admin:false},{'x-ovranto-account-id':session==='cap-template-malformed'?'invalid':trainerId});
    }
    const header=session.startsWith('program-detail-')?{'x-ovranto-account-id':session==='program-detail-bad-header'?'invalid':trainerId}:{};
    return send(200,{athlete:true,trainer:[...trainerSessions,'revoked','admin'].includes(session),admin:session==='admin'},header);
  }
  if(session==='revoked')return send(403,{denied:true});
  if(!trainerSessions.includes(session))return send(403,{denied:true});
  const otherTrainer=['other-trainer','cap-list-other'].includes(session);
  const accountId=otherTrainer?foreignId:trainerId;
  if(path==='/v1/users/me'||path==='/users/me'){
    console.log('identity-read:'+session+':'+path);
    if(session==='legacy-identity'&&path==='/v1/users/me')return send(404,{message:'Cannot GET /v1/users/me'});
    if(session==='identity-401')return send(401,{denied:true});
    if(session==='identity-403')return send(403,{denied:true});
    if(session==='identity-404')return send(404,{message:'Account not found'});
    if(session==='identity-429'||(session==='identity-next-429'&&++next429Reads>1))return send(429,{denied:true},{'retry-after':'60'});
    if(session==='identity-outage')return send(503,{denied:true});
    if(session==='identity-malformed')return send(200,{id:'invalid'});
    return send(200,{id:accountId});
  }
  if(path==='/v1/trainer-athletes'){
    console.log('private-read:'+session+':'+path);
    if(session==='cap-template-denied')return send(403,{denied:true});
    const owner=['foreign-owner','cap-list-foreign','cap-template-foreign'].includes(session)?foreignId:accountId;
    return send(200,{data:[{id:otherTrainer?'00000000-0000-4000-8000-000000000021':'00000000-0000-4000-8000-000000000001',status:'ACTIVE',
      trainerId:owner,trainer:{id:owner},athleteId,
      athlete:{id:session==='athlete-mismatch'?foreignId:athleteId,role:'ATHLETE',email:otherTrainer?'other-athlete@example.test':'private-athlete@example.test'}}],
      meta:{total:1,totalPages:1,take:8,skip:0}});
  }
  if(path==='/v1/trainer-dashboard/overview')return send(200,{asOf:'2026-11-27T12:00:00.000Z',windowStart:'2026-10-28T12:00:00.000Z',activeClients:1,activeProgramAssignments:0,completedProgramWorkouts30d:0});
  if(path==='/v1/trainer-dashboard/clients/00000000-0000-4000-8000-000000000001/progress'){
    console.log('private-read:'+session+':'+path);
    return send(200,{asOf:'2026-11-27T12:00:00.000Z',windowStart:'2026-10-28T12:00:00.000Z',activeProgramAssignments:0,completedProgramWorkouts30d:0});
  }
  if(path==='/v1/trainer-athletes/00000000-0000-4000-8000-000000000001'){
    console.log('private-read:'+session+':'+path);
    const owner=['chooser-mismatch','detail-foreign-owner','cap-list-chooser-mismatch'].includes(session)?foreignId:trainerId;
    return send(200,{id:'00000000-0000-4000-8000-000000000001',status:'ACTIVE',trainerId:owner,trainer:{id:owner},athleteId,athlete:{id:athleteId,role:'ATHLETE',email:session.startsWith('cap-template-')?'private-athlete@example.test':'chooser-private@example.test'}});
  }
  if(path==='/v1/training-programs/assignments'){
    console.log('private-read:'+session+':'+path);
    const relationId='00000000-0000-4000-8000-000000000001';
    const programId='00000000-0000-4000-8000-000000000002';
    const versionId='00000000-0000-4000-8000-000000000003';
    const query=new URL(req.url,'http://fixture').searchParams;
    if(query.get('trainerAthleteId')!==relationId||query.get('view')!=='summary'||query.get('page')!=='1'||query.get('limit')!=='8')return send(400,{denied:true});
    const row={id:'00000000-0000-4000-8000-000000000031',trainerAthleteId:relationId,athleteId,assignedById:trainerId,versionId,status:'ACTIVE',
      trainerAthlete:{id:relationId,trainerId,athleteId,status:'ACTIVE'},athlete:{id:athleteId},assignedBy:{id:trainerId},
      version:{id:versionId,programId,version:1,title:'Assignment Fixture Version',status:'PUBLISHED',program:{id:programId,trainerId,status:'ARCHIVED'}}};
    const historical={...row,id:'00000000-0000-4000-8000-000000000032',status:'COMPLETED'};
    if(session==='assignment-active-collision')historical.status='ACTIVE';
    if(session==='assignment-version-collision'){
      historical.versionId='00000000-0000-4000-8000-000000000004';
      historical.version={...historical.version,id:historical.versionId,title:'Conflicting Assignment Version'};
    }
    if(session==='assignment-title-conflict')historical.version={...historical.version,title:'Conflicting Assignment Version'};
    return send(200,{data:[row,historical],meta:{total:2,totalPages:1,take:8,skip:0}});
  }
  if(path==='/v1/training-programs/00000000-0000-4000-8000-000000000002'){
    console.log('private-read:'+session+':'+path);
    const owner=session==='program-detail-foreign'?foreignId:accountId;
    return send(200,{id:'00000000-0000-4000-8000-000000000002',trainerId:owner,status:'PUBLISHED',versions:[{id:'00000000-0000-4000-8000-000000000003',title:'Private Detail Fixture Program',version:1,status:'PUBLISHED',description:'Private Detail Fixture Description',durationWeeks:2}],createdAt:null,updatedAt:null});
  }
  if(path==='/v1/training-programs/00000000-0000-4000-8000-000000000002/published-versions'){
    console.log('private-read:'+session+':'+path);
    return send(200,{data:[{id:'00000000-0000-4000-8000-000000000003',programId:'00000000-0000-4000-8000-000000000002',version:1,status:'PUBLISHED',title:'Chooser Fixture Version',publishedAt:'2026-11-20T12:00:00.000Z'}],nextBeforeVersion:null});
  }
  if(path==='/v1/training-programs'){
    console.log('private-read:'+session+':'+path);
    const program={id:otherTrainer?'00000000-0000-4000-8000-000000000022':'00000000-0000-4000-8000-000000000002',trainerId:['foreign-program','cap-list-foreign'].includes(session)?foreignId:accountId,status:'DRAFT',versions:[{id:otherTrainer?'00000000-0000-4000-8000-000000000023':'00000000-0000-4000-8000-000000000003',title:otherTrainer?'Other Fixture Program':'Private Fixture Program',version:1,status:'DRAFT',publishedAt:null}]};
    if(session==='cap-list-revoked-list')return send(403,{denied:true});
    if(session==='chooser-program-outage')return send(503,{denied:true});
    const chooser=new URL(req.url,'http://fixture').searchParams.get('status')==='PUBLISHED';
    if(chooser){
      program.status='PUBLISHED';program.versions[0].status='PUBLISHED';program.versions[0].publishedAt='2026-11-20T12:00:00.000Z';
    }
    const data=[program];
    if(session==='colliding-program-version')data.push({...program,id:'00000000-0000-4000-8000-000000000004',versions:[{...program.versions[0],title:'Colliding Fixture Program'}]});
    return send(200,{data,meta:{total:data.length,totalPages:1,take:Number(new URL(req.url,'http://fixture').searchParams.get('limit')),skip:0}});
  }
  const templateId='00000000-0000-4000-8000-000000000041';
  const folderId='00000000-0000-4000-8000-000000000042';
  const timestamp='2026-11-27T12:00:00.000Z';
  const dates={createdAt:timestamp,updatedAt:timestamp,archivedAt:null};
  const folder={id:folderId,name:'Private Fixture Folder',sortOrder:0,...dates};
  const revision='a'.repeat(64);
  if(path==='/v1/workout-templates/'+templateId){
    console.log('private-read:'+session+':'+path);
    return send(200,{revision,template:{id:templateId,folderId,title:'Private Fixture Template',notes:null,sortOrder:0,...dates,exercises:[{id:'00000000-0000-4000-8000-000000000043',exerciseId:'00000000-0000-4000-8000-000000000044',exerciseNameSnapshot:'Bench',exerciseTypeSnapshot:'STRENGTH',sortOrder:0,notes:null,sets:[{id:'00000000-0000-4000-8000-000000000045',setNumber:1,setType:'WORKING',plannedReps:8,plannedWeightKg:'62.5',plannedDurationSeconds:null,plannedDistanceMeters:null,restSeconds:0,targetRpe:null,targetRir:0,notes:null}]}]}});
  }
  if(path==='/v1/template-folders/'+folderId){
    console.log('private-read:'+session+':'+path);
    return send(200,folder);
  }
  if(path==='/v1/template-folders'){
    console.log('private-read:'+session+':'+path);
    return send(200,{data:[folder],meta:{total:1,totalPages:1,take:100,skip:0}});
  }
  if(path==='/v1/template-shares'){
    console.log('private-read:'+session+':'+path);
    return send(200,{data:[{id:'00000000-0000-4000-8000-000000000046',templateId,relationshipId:'00000000-0000-4000-8000-000000000001',trainerId:session==='cap-template-foreign'?foreignId:trainerId,athleteId,revision,grantedAt:timestamp,revokedAt:null,revokedById:null}],meta:{total:1,totalPages:1,take:20,skip:0}});
  }
  if(path.startsWith('/v1/training-programs/'))console.log('private-read:'+session+':'+path);
  send(404,{denied:true});
}).listen(3000,'0.0.0.0');
`;
docker('network', 'create', network);
try {
  ids.push(
    docker(
      'run',
      '-d',
      '--network',
      network,
      '--network-alias',
      'api',
      '--entrypoint',
      'node',
      image,
      '-e',
      fixture,
    ),
  );
  const id = docker(
    'run',
    '-d',
    '--init',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--network',
    network,
    '-p',
    '127.0.0.1::3000',
    image,
  );
  ids.push(id);
  const origin = 'http://' + docker('port', id, '3000/tcp');
  const request = (path, init = {}) =>
    fetch(origin + path, { signal: AbortSignal.timeout(5000), redirect: 'manual', ...init });
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try {
      if ((await request('/login')).status === 200) {
        ready = true;
        break;
      }
    } catch {
      /* startup */
    }
    await sleep(1000);
  }
  assert.ok(ready, 'Trainer did not become ready');
  assert.notEqual(docker('exec', id, 'id', '-u'), '0');
  const login = await request('/login', { headers: { 'accept-language': 'en' } });
  const html = await login.text();
  assert.match(html, /<html[^>]*lang="en"/);
  assert.match(html, /noindex/);
  const css = html.match(/href="(\/_next\/static\/[^"]+\.css[^"]*)"/)?.[1];
  assert.ok(css);
  assert.equal((await request(css.replaceAll('&amp;', '&'))).status, 200);
  assert.equal((await request('/backend/users/me/capabilities')).status, 401);
  const payload = JSON.stringify({ email: 'fixture@example.test' });
  assert.equal(
    (
      await request('/backend/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
      })
    ).status,
    403,
  );
  const auth = await request('/backend/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: payload,
  });
  assert.equal(auth.status, 200);
  const cookies = auth.headers.getSetCookie();
  assert.equal(cookies.length, 2);
  assert.ok(cookies.every((c) => /HttpOnly/i.test(c) && /Secure/i.test(c) && !/Domain=/i.test(c)));
  const cookie = cookies.map((c) => c.split(';')[0]).join('; ');
  const grants = await request('/backend/users/me/capabilities', { headers: { cookie } });
  assert.equal(grants.status, 200);
  assert.equal((await grants.json()).trainer, true);
  assert.match(grants.headers.get('cache-control') ?? '', /no-store/);
  const workspace = async (cookie = '') => {
    const res = await request('/workspace', { headers: { cookie, 'accept-language': 'en' } });
    assert.equal(res.status, 200);
    return res.text();
  };
  const fixtureReads = (kind, session, path) =>
    docker('logs', ids[0])
      .split('\n')
      .filter((line) => line === kind + ':' + session + ':' + path).length;
  const identityReads = (session, path = '/v1/users/me') =>
    fixtureReads('identity-read', session, path);
  const assertPrivateReads = (session, count) => {
    for (const path of ['/v1/trainer-athletes', '/v1/training-programs']) {
      assert.equal(fixtureReads('private-read', session, path), count, session + ': ' + path);
    }
  };
  const approved = await workspace(cookie);
  assert.equal(identityReads('trainer'), 1, 'dashboard must read identity once');
  assertPrivateReads('trainer', 1);
  const repeat = await workspace(cookie);
  assert.match(repeat, /Private Fixture Program/);
  assert.equal(identityReads('trainer'), 2, 'new render must read identity again');
  assertPrivateReads('trainer', 2);
  const other = await workspace('pilot_session=other-trainer');
  assert.match(other, /Other Fixture Program/);
  assert.match(other, /other-athlete@example.test/);
  assert.doesNotMatch(other, /Private Fixture Program|private-athlete@example.test/);
  assert.equal(identityReads('other-trainer'), 1);
  assertPrivateReads('other-trainer', 1);
  const [parallelPrimary, parallelOther] = await Promise.all([
    workspace(cookie),
    workspace('pilot_session=other-trainer'),
  ]);
  assert.match(parallelPrimary, /Private Fixture Program/);
  assert.match(parallelPrimary, /private-athlete@example.test/);
  assert.doesNotMatch(parallelPrimary, /Other Fixture Program|other-athlete@example.test/);
  assert.match(parallelOther, /Other Fixture Program/);
  assert.match(parallelOther, /other-athlete@example.test/);
  assert.doesNotMatch(parallelOther, /Private Fixture Program|private-athlete@example.test/);
  assert.equal(identityReads('trainer'), 3);
  assert.equal(identityReads('other-trainer'), 2);
  assertPrivateReads('trainer', 3);
  assertPrivateReads('other-trainer', 2);
  assert.match(parallelOther, /\/workspace\/clients\/00000000-0000-4000-8000-000000000021/);
  assert.match(parallelOther, /\/workspace\/programs\/00000000-0000-4000-8000-000000000022/);
  assert.doesNotMatch(
    parallelPrimary,
    /\/workspace\/(?:clients|programs)\/00000000-0000-4000-8000-00000000002[12]/,
  );
  assert.doesNotMatch(
    parallelOther,
    /\/workspace\/(?:clients|programs)\/00000000-0000-4000-8000-00000000000[12]/,
  );
  const simultaneous = await Promise.all([workspace(cookie), workspace(cookie)]);
  for (const page of simultaneous) assert.match(page, /Private Fixture Program/);
  assert.equal(identityReads('trainer'), 5, 'concurrent documents must not share identity');
  assertPrivateReads('trainer', 5);
  const legacy = await workspace('pilot_session=legacy-identity');
  assert.match(legacy, /Private Fixture Program/);
  assert.equal(identityReads('legacy-identity'), 1);
  assert.equal(identityReads('legacy-identity', '/users/me'), 1);
  assertPrivateReads('legacy-identity', 1);

  // A fresh render with exactly the same cookie must not reuse a successful
  // identity snapshot after the upstream begins rate-limiting that session.
  const first = await workspace('pilot_session=identity-next-429');
  assert.match(first, /Private Fixture Program/);
  assert.match(first, /private-athlete@example.test/);
  assert.equal(identityReads('identity-next-429'), 1);
  assertPrivateReads('identity-next-429', 1);
  const limited = await workspace('pilot_session=identity-next-429');
  assert.match(limited, /Unable to load programs/);
  assert.match(limited, /Unable to load client data/);
  assert.doesNotMatch(limited, /Private Fixture Program|private-athlete@example.test/);
  assert.equal(identityReads('identity-next-429'), 2);
  assert.equal(identityReads('identity-next-429', '/users/me'), 0);
  assertPrivateReads('identity-next-429', 1);

  for (const [session, title] of [
    ['identity-401', 'Sign-in required'],
    ['identity-403', 'Trainer access not approved'],
  ]) {
    const page = await workspace('pilot_session=' + session);
    assert.match(page, /id="workspace-access"/);
    assert.ok(page.includes(title), session + ': expected ' + title);
    assert.doesNotMatch(
      page,
      /Private Fixture Program|private-athlete@example.test|id="workspace-title"/,
    );
    assert.equal(identityReads(session), 1);
    assert.equal(identityReads(session, '/users/me'), 0);
    assertPrivateReads(session, 0);
  }

  assert.match(approved, /id="workspace-title"/);
  assert.match(approved, /private-athlete@example.test/);
  assert.match(approved, /\/workspace\/clients\/00000000-0000-4000-8000-000000000001/);
  assert.match(approved, /Private Fixture Program/);
  for (const [session, title] of [
    ['', 'Sign-in required'],
    ['athlete', 'Trainer access not approved'],
    ['admin', 'Trainer access not approved'],
    ['revoked', 'Trainer access not approved'],
    ['malformed', 'Unable to verify access'],
    ['outage', 'Unable to verify access'],
  ]) {
    const page = await workspace(session ? 'pilot_session=' + session : '');
    assert.match(page, /id="workspace-access"/);
    assert.ok(page.includes(title), session + ': expected ' + title);
    assert.doesNotMatch(
      page,
      /private-athlete@example.test|Private Fixture Program|id="workspace-title"/,
    );
  }
  // A valid capability alone is insufficient: private client rows must also
  // match the independently authenticated account and participant projection.
  for (const session of [
    'identity-outage',
    'identity-malformed',
    'identity-404',
    'identity-429',
    'foreign-owner',
    'athlete-mismatch',
  ]) {
    const page = await workspace('pilot_session=' + session);
    assert.match(page, /id="workspace-title"/);
    assert.match(page, /Unable to load client data/);
    if (session.startsWith('identity-')) {
      assert.equal(identityReads(session), 1);
      assert.equal(identityReads(session, '/users/me'), 0);
      assertPrivateReads(session, 0);
      assert.match(page, /Unable to load programs/);
      assert.doesNotMatch(
        page,
        /Private Fixture Program|\/workspace\/programs\/00000000-0000-4000-8000-000000000002/,
      );
    } else {
      assert.match(page, /Private Fixture Program/);
    }
    assert.doesNotMatch(
      page,
      /private-athlete@example.test|\/workspace\/clients\/00000000-0000-4000-8000-000000000001/,
    );
  }
  const foreignProgram = await workspace('pilot_session=foreign-program');
  assert.match(foreignProgram, /id="workspace-title"/);
  assert.match(foreignProgram, /private-athlete@example.test/);
  assert.match(foreignProgram, /Unable to load programs/);
  assert.doesNotMatch(
    foreignProgram,
    /Private Fixture Program|\/workspace\/programs\/00000000-0000-4000-8000-000000000002/,
  );
  // Identical version IDs on two different owned programs invalidate the complete
  // program preview, without discarding the independent valid client read.
  const collision = await workspace('pilot_session=colliding-program-version');
  assert.match(collision, /id="workspace-title"/);
  assert.match(collision, /private-athlete@example.test/);
  assert.match(collision, /Unable to load programs/);
  assert.doesNotMatch(
    collision,
    /Private Fixture Program|Colliding Fixture Program|\/workspace\/programs\/00000000-0000-4000-8000-00000000000[24]/,
  );
  assert.equal(identityReads('colliding-program-version'), 1);
  assertPrivateReads('colliding-program-version', 1);
  // The client-first chooser must never join an earlier contact projection to
  // an unrelated or unavailable account, even when each response is plausible.
  const chooserProgramPath = '/v1/training-programs';
  const chooserVersionPath =
    '/v1/training-programs/00000000-0000-4000-8000-000000000002/published-versions';
  const chooser = async (session) => {
    const res = await request(
      '/workspace/clients/00000000-0000-4000-8000-000000000001/select-program?programId=00000000-0000-4000-8000-000000000002&versionId=00000000-0000-4000-8000-000000000003',
      { headers: { cookie: 'pilot_session=' + session, 'accept-language': 'en' } },
    );
    assert.equal(res.status, 200);
    return res.text();
  };
  const validChooser = await chooser('chooser-ok');
  assert.match(validChooser, /id="program-choice-title"/);
  assert.match(validChooser, /chooser-private@example.test/);
  assert.match(validChooser, /Chooser Fixture Version/);
  assert.equal(identityReads('chooser-ok'), 1);
  assert.equal(fixtureReads('private-read', 'chooser-ok', chooserProgramPath), 1);
  assert.equal(fixtureReads('private-read', 'chooser-ok', chooserVersionPath), 1);
  for (const session of [
    'chooser-mismatch',
    'identity-malformed',
    'identity-outage',
    'identity-404',
    'identity-429',
    'identity-401',
    'identity-403',
  ]) {
    const identityBefore = identityReads(session);
    const programBefore = fixtureReads('private-read', session, chooserProgramPath);
    const page = await chooser(session);
    assert.match(page, /id="program-choice-blocked"/, session);
    assert.doesNotMatch(
      page,
      /chooser-private@example.test|Chooser Fixture Version|Private Fixture Program|id="program-choice-title"/,
      session,
    );
    assert.equal(identityReads(session), identityBefore + 1);
    assert.equal(fixtureReads('private-read', session, chooserProgramPath), programBefore);
    assert.equal(fixtureReads('private-read', session, chooserVersionPath), 0);
  }
  const unavailableChooser = await chooser('chooser-program-outage');
  assert.match(unavailableChooser, /id="program-choice-title"/);
  assert.match(unavailableChooser, /chooser-private@example.test/);
  assert.doesNotMatch(unavailableChooser, /Chooser Fixture Version|Private Fixture Program/);
  assert.equal(identityReads('chooser-program-outage'), 1);
  assert.equal(fixtureReads('private-read', 'chooser-program-outage', chooserProgramPath), 1);
  assert.equal(fixtureReads('private-read', 'chooser-program-outage', chooserVersionPath), 0);
  // Page-local consistency must fail closed at the real SSR list boundary,
  // without hiding independent valid contact/progress or making another read.
  for (const session of [
    'assignment-history-ok',
    'assignment-active-collision',
    'assignment-version-collision',
    'assignment-title-conflict',
  ]) {
    const res = await request('/workspace/clients/00000000-0000-4000-8000-000000000001', {
      headers: { cookie: 'pilot_session=' + session, 'accept-language': 'en' },
    });
    assert.equal(res.status, 200);
    const page = await res.text();
    assert.match(page, /id="client-progress-title"/);
    assert.match(page, /chooser-private@example.test/);
    if (session === 'assignment-history-ok') {
      assert.match(page, /Assignment Fixture Version/);
      assert.doesNotMatch(page, /<p class="font-medium">Unable to load assigned programs[.]<\/p>/);
    } else {
      assert.match(
        page,
        /<p class="font-medium">Unable to load assigned programs[.]<\/p>/,
        session,
      );
      assert.doesNotMatch(
        page,
        /Assignment Fixture Version|Conflicting Assignment Version/,
        session,
      );
    }
    assert.equal(fixtureReads('private-read', session, '/v1/training-programs/assignments'), 1);
    assert.equal(identityReads(session), 1);
  }
  const detailProgressPath =
    '/v1/trainer-dashboard/clients/00000000-0000-4000-8000-000000000001/progress';
  const detailRelationPath = '/v1/trainer-athletes/00000000-0000-4000-8000-000000000001';
  for (const session of [
    'detail-foreign-owner',
    'identity-malformed',
    'identity-outage',
    'identity-404',
    'identity-429',
    'identity-401',
    'identity-403',
  ]) {
    const identityBefore = identityReads(session);
    const progressBefore = fixtureReads('private-read', session, detailProgressPath);
    const relationBefore = fixtureReads('private-read', session, detailRelationPath);
    const assignmentBefore = fixtureReads(
      'private-read',
      session,
      '/v1/training-programs/assignments',
    );
    const res = await request('/workspace/clients/00000000-0000-4000-8000-000000000001', {
      headers: { cookie: 'pilot_session=' + session, 'accept-language': 'en' },
    });
    assert.equal(res.status, 200);
    const page = await res.text();
    assert.match(page, /id="client-progress-blocked"/, session);
    assert.doesNotMatch(
      page,
      /chooser-private@example.test|Assignment Fixture Version|id="client-progress-title"/,
      session,
    );
    assert.equal(identityReads(session), identityBefore + 1);
    assert.equal(
      fixtureReads('private-read', session, '/v1/training-programs/assignments'),
      assignmentBefore,
    );
    const projectionReads = session === 'detail-foreign-owner' ? 1 : 0;
    assert.equal(
      fixtureReads('private-read', session, detailProgressPath),
      progressBefore + projectionReads,
    );
    assert.equal(
      fixtureReads('private-read', session, detailRelationPath),
      relationBefore + projectionReads,
    );
  }
  // Every direct program route must bind the parent to the live identity
  // before fetching a child projection or rendering any private program data.
  const programDetailPath = '/workspace/programs/00000000-0000-4000-8000-000000000002';
  const detailApiPath = '/v1/training-programs/00000000-0000-4000-8000-000000000002';
  const programPage = async (session, suffix = '') => {
    const res = await request(programDetailPath + suffix, {
      headers: { cookie: 'pilot_session=' + session, 'accept-language': 'en' },
    });
    assert.equal(res.status, 200);
    return res.text();
  };
  const programTitle = 'Private Detail Fixture Program';
  assert.match(await programPage('program-detail-header'), new RegExp(programTitle));
  assert.equal(identityReads('program-detail-header'), 0);
  assert.equal(fixtureReads('private-read', 'program-detail-header', detailApiPath), 1);
  assert.match(await programPage('program-detail-header'), new RegExp(programTitle));
  assert.equal(identityReads('program-detail-header'), 0);
  assert.equal(fixtureReads('private-read', 'program-detail-header', detailApiPath), 2);

  const suffixes = [
    '',
    '/edit',
    '/settings',
    '/preview',
    '/versions',
    '/versions/00000000-0000-4000-8000-000000000003',
    '/versions/00000000-0000-4000-8000-000000000003/assign',
  ];
  for (const suffix of suffixes) {
    assert.doesNotMatch(
      await programPage('program-detail-foreign', suffix),
      new RegExp(programTitle),
    );
    assert.doesNotMatch(
      await programPage('program-detail-bad-header', suffix),
      new RegExp(programTitle),
    );
  }
  assert.equal(identityReads('program-detail-foreign'), 0);
  assert.equal(identityReads('program-detail-bad-header'), 0);
  assert.equal(
    fixtureReads('private-read', 'program-detail-foreign', detailApiPath),
    suffixes.length,
  );
  assert.equal(fixtureReads('private-read', 'program-detail-bad-header', detailApiPath), 0);
  const foreignReads = docker('logs', ids[0])
    .split('\n')
    .filter((line) => line.startsWith('private-read:program-detail-foreign:'));
  assert.equal(foreignReads.length, suffixes.length, 'denied parent must not request child data');
  const legacyBefore = identityReads('legacy-identity');
  const legacyFallbackBefore = identityReads('legacy-identity', '/users/me');
  assert.match(await programPage('legacy-identity'), new RegExp(programTitle));
  assert.equal(identityReads('legacy-identity'), legacyBefore + 1);
  assert.equal(identityReads('legacy-identity', '/users/me'), legacyFallbackBefore + 1);

  // Modern capability identity: no account GET, but freshness and ownership
  // still apply across independent document requests, including parallel accounts.
  const [modernPrimary, modernOther] = await Promise.all([
    workspace('pilot_session=cap-list-primary'),
    workspace('pilot_session=cap-list-other'),
  ]);
  assert.match(modernPrimary, /Private Fixture Program/);
  assert.match(modernPrimary, /private-athlete@example.test/);
  assert.doesNotMatch(modernPrimary, /Other Fixture Program|other-athlete@example.test/);
  assert.match(modernOther, /Other Fixture Program/);
  assert.match(modernOther, /other-athlete@example.test/);
  assert.doesNotMatch(modernOther, /Private Fixture Program|private-athlete@example.test/);
  const assertModern = (session, capabilities, clients, programs) => {
    assert.equal(identityReads(session), 0, session);
    assert.equal(identityReads(session, '/users/me'), 0, session);
    assert.equal(
      fixtureReads('capability-read', session, '/v1/users/me/capabilities'),
      capabilities,
      session,
    );
    assert.equal(fixtureReads('private-read', session, '/v1/trainer-athletes'), clients, session);
    assert.equal(fixtureReads('private-read', session, chooserProgramPath), programs, session);
  };
  assertModern('cap-list-primary', 1, 1, 1);
  assertModern('cap-list-other', 1, 1, 1);
  assert.match(await workspace('pilot_session=cap-list-primary'), /Private Fixture Program/);
  assertModern('cap-list-primary', 2, 2, 2);
  const libraryResponse = await request('/workspace/programs', {
    headers: { cookie: 'pilot_session=cap-list-primary', 'accept-language': 'en' },
  });
  assert.equal(libraryResponse.status, 200);
  assert.match(await libraryResponse.text(), /Private Fixture Program/);
  assertModern('cap-list-primary', 3, 2, 3);
  const modernChooser = await chooser('cap-list-primary');
  assert.match(modernChooser, /chooser-private@example.test/);
  assert.match(modernChooser, /Chooser Fixture Version/);
  assertModern('cap-list-primary', 4, 2, 4);
  assert.equal(fixtureReads('private-read', 'cap-list-primary', chooserVersionPath), 1);
  for (const session of ['cap-list-foreign', 'cap-list-malformed', 'cap-list-revoked-list']) {
    assert.doesNotMatch(
      await workspace('pilot_session=' + session),
      /Private Fixture Program|private-athlete@example.test/,
      session,
    );
    const reads = session === 'cap-list-malformed' ? 0 : 1;
    assertModern(session, 1, reads, reads);
  }
  const blockedChooser = await chooser('cap-list-chooser-mismatch');
  assert.match(blockedChooser, /id="program-choice-blocked"/);
  assert.doesNotMatch(blockedChooser, /chooser-private@example.test|Chooser Fixture Version/);
  assertModern('cap-list-chooser-mismatch', 1, 0, 0);
  assert.equal(fixtureReads('private-read', 'cap-list-chooser-mismatch', chooserVersionPath), 0);
  assert.match(await workspace('pilot_session=cap-list-next-429'), /Private Fixture Program/);
  assert.doesNotMatch(
    await workspace('pilot_session=cap-list-next-429'),
    /Private Fixture Program|private-athlete@example.test/,
  );
  assertModern('cap-list-next-429', 2, 1, 1);

  // Template routes reuse only the current capability identity, including
  // editing, new folder destination, lifecycle, recipient selection and receipts.
  const templateId = '00000000-0000-4000-8000-000000000041';
  const folderId = '00000000-0000-4000-8000-000000000042';
  const receiptId = '00000000-0000-4000-8000-000000000046';
  const templateApi = '/v1/workout-templates/' + templateId;
  const templatePath = '/workspace/templates/' + templateId;
  const shareRoute = templatePath + '/share?relationId=00000000-0000-4000-8000-000000000001';
  const templatePage = async (session, path) => {
    const response = await request(path, {
      headers: { cookie: 'pilot_session=' + session, 'accept-language': 'en' },
    });
    assert.equal(response.status, 200);
    return response.text();
  };
  const primaryTemplateSession = 'cap-template-primary';
  assert.match(
    await templatePage(primaryTemplateSession, templatePath),
    /Private Fixture Template/,
  );
  assert.match(
    await templatePage(primaryTemplateSession, templatePath + '/manage'),
    /Private Fixture Template/,
  );
  assert.match(
    await templatePage(primaryTemplateSession, '/workspace/templates/new?folderId=' + folderId),
    /Private Fixture Folder/,
  );
  const share = await templatePage(primaryTemplateSession, shareRoute);
  assert.match(share, /Private Fixture Template/);
  assert.match(share, /private-athlete@example.test/);
  assert.match(
    await templatePage(primaryTemplateSession, '/workspace/templates/shares'),
    new RegExp(receiptId),
  );
  assert.equal(identityReads(primaryTemplateSession), 0);
  assert.equal(identityReads(primaryTemplateSession, '/users/me'), 0);
  assert.equal(
    fixtureReads('capability-read', primaryTemplateSession, '/v1/users/me/capabilities'),
    5,
  );
  assert.equal(fixtureReads('private-read', primaryTemplateSession, templateApi), 3);
  assert.equal(fixtureReads('private-read', primaryTemplateSession, '/v1/template-folders'), 1);
  assert.equal(
    fixtureReads('private-read', primaryTemplateSession, '/v1/template-folders/' + folderId),
    1,
  );
  assert.equal(fixtureReads('private-read', primaryTemplateSession, '/v1/trainer-athletes'), 1);
  assert.equal(
    fixtureReads(
      'private-read',
      primaryTemplateSession,
      '/v1/trainer-athletes/00000000-0000-4000-8000-000000000001',
    ),
    1,
  );
  assert.equal(fixtureReads('private-read', primaryTemplateSession, '/v1/template-shares'), 1);
  for (const session of ['cap-template-foreign', 'cap-template-denied']) {
    assert.doesNotMatch(
      await templatePage(session, shareRoute),
      /Private Fixture Template|private-athlete@example.test/,
    );
    assert.equal(identityReads(session), 0);
    assert.equal(fixtureReads('private-read', session, templateApi), 1);
    assert.equal(fixtureReads('private-read', session, '/v1/trainer-athletes'), 1);
    assert.equal(
      fixtureReads(
        'private-read',
        session,
        '/v1/trainer-athletes/00000000-0000-4000-8000-000000000001',
      ),
      0,
    );
  }
  assert.doesNotMatch(
    await templatePage('cap-template-foreign', '/workspace/templates/shares'),
    new RegExp(receiptId),
  );
  assert.equal(identityReads('cap-template-foreign'), 0);
  for (const session of ['cap-template-malformed', 'identity-403', 'identity-429']) {
    const identityBefore = identityReads(session);
    assert.doesNotMatch(
      await templatePage(session, shareRoute),
      /Private Fixture Template|private-athlete@example.test/,
    );
    assert.equal(
      identityReads(session),
      identityBefore + (session === 'cap-template-malformed' ? 0 : 1),
    );
    assert.equal(fixtureReads('private-read', session, templateApi), 0);
  }

  for (const env of [
    ['GYM_API_INTERNAL_URL=http://wrong:3000'],
    ['OVRANTO_API_INTERNAL_URL=http://wrong:3000'],
    ['OVRANTO_API_INTERNAL_URL=http://wrong:3000', 'GYM_API_INTERNAL_URL=http://wrong:3000'],
    ['OVRANTO_API_INTERNAL_URL='],
    ['GYM_API_INTERNAL_URL='],
  ]) {
    const bad = docker('run', '-d', ...env.flatMap((value) => ['-e', value]), image);
    ids.push(bad);
    assert.equal(docker('wait', bad), '1');
    const logs = spawnSync('docker', ['logs', bad], { encoding: 'utf8' });
    assert.equal(logs.status, 0);
    assert.match(logs.stdout + logs.stderr, /Invalid fixed API origin/);
  }
  console.log(
    'Trainer Web container smoke passed: rewrite, cookies, capability, revocation, client/program/template identity gates, per-render request budget and account isolation, noindex, assets, fixed upstream.',
  );
} catch (error) {
  for (const id of ids) console.error(docker('logs', id));
  throw error;
} finally {
  for (const id of ids.reverse()) docker('rm', '-f', id);
  docker('network', 'rm', network);
}

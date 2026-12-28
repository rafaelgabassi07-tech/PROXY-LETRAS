import assert from 'node:assert/strict';
import { handleApiRequest } from '../server/proxyRouter.js';
import { clearCache, getCacheStats } from '../server/lyricsService.js';
import { recordingInfo, stripCues } from '../server/recording.js';

// Offline fixtures only. No song requests or credentials.
const syncedLyrics = '[00:05.00]<00:05.00>Um <00:05.40>dois\n[00:09.20]Três';
const track = { trackName:'Relógio de teste', artistName:'Grupo 42', plainLyrics:'Um dois\nTrês', albumName:'Sessão' };
const versions = [{ ...track, id:91, duration:225, syncedLyrics }, { ...track, id:92, duration:180, syncedLyrics }];
const headers = { 'X-Lyrics-Client-Mode':'player', 'X-Lyrics-Duration-Ms':'180000' };
const call = (route, body, h=headers) => handleApiRequest('/api/proxy/lyrics/'+route, 'POST', h, body);
const identity = { title:track.trackName, artist:track.artistName };
const before = globalThis.fetch;
const calls = [];
globalThis.fetch = async target => {
    const url = new URL(target);
    calls.push(url.pathname);
    assert.equal(url.hostname, 'lrclib.net');
    if (url.pathname === '/api/search') return Response.json(versions);
    assert.equal(url.pathname, '/api/get/92');
    return Response.json(versions[1]);
};
try {
    clearCache();
    const [first,second] = await Promise.all([call('search',identity), call('search',identity)]);
    assert.equal(first.status,200);
    assert.deepEqual(first.body.data, second.body.data);
    assert.deepEqual(first.body.data.map(row=>row.providerRef), ['92','91']);
    const item = first.body.data[0];
    assert.equal(item.syncedLyrics, undefined);
    assert.equal(item.hasSyncedLyrics, true);
    const input={...identity,provider:'lrclib',id:item.id,providerRef:item.providerRef,sourceUrl:item.sourceUrl};
    const [left,right]=await Promise.all([call('get',input), call('get',input)]);
    assert.equal(left.body.data.syncedLyrics,syncedLyrics);
    assert.equal(right.body.data.fullLyrics,track.plainLyrics);
    assert.equal(left.body.data.durationMs,180000);
    assert.equal((await call('get',input)).body.cached,true);
    assert.deepEqual(calls,['/api/search','/api/get/92']);
    const changed=await call('search',identity,{...headers,'X-Lyrics-Duration-Ms':'225000'});
    assert.equal(changed.body.data[0].providerRef,'91');
    assert.equal(getCacheStats().pending,0);
    assert.equal(recordingInfo({duration:12,syncedLyrics:'[01:00]fora'}).hasSyncedLyrics,false);
    assert.equal(stripCues(syncedLyrics),track.plainLyrics);
    console.log('PLAYER_OK');
} finally {
    globalThis.fetch=before;
    clearCache();
}

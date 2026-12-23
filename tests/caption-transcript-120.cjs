// Caption transcript for recording-scene recordings (1.2.0): while the recording scene records with "Save a
// transcript" ticked, the captions on screen are written as an .srt timed from the start of the recording, named
// like the recording when it stops; nothing is left when nothing was said, nothing happens when the box is not
// ticked, and LocalVocal's own transcript (OBS's recording) is unchanged.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const T = require('../DesktopSource/caption-transcript.cjs');
// A recording named with the game (Settings → OBS → "Add the game to recording file names") is found too.
{
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-game-'));
  fs.writeFileSync(path.join(d, '2026-12-19 20-15-04 Monster Hunter Wilds Recording scene.mkv'), '');
  assert.equal(
    T.matchRecording(d, new Date(2026, 11, 19, 20, 15, 3).getTime()),
    '2026-12-19 20-15-04 Monster Hunter Wilds Recording scene'
  );
  fs.rmSync(d, { recursive: true, force: true });
}
const C = require('../DesktopSource/captions.cjs');
const { OBSControls } = require('../DesktopSource/obs-controls.cjs');
const nl = s => s.replace(/\r\n/g, '\n');

(async () => {
  assert.equal(T.stamp(0), '00:00:00,000');
  assert.equal(T.stamp(3723456), '01:02:03,456');
  const since = new Date(2026, 11, 19, 20, 15, 3).getTime();
  assert.equal(T.baseName(since), '2026-12-19 20-15-03 Recording scene');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-transcript-'));
  try {
    // Cues from the text on screen: rolling text, a gap, words left on screen too long, a flicker left out.
    let now = since;
    const t = new T.Transcript({ read: async () => '', dir, since, now: () => now });
    const at = (s, text) => t.see(text, since + s * 1000);
    at(1, 'hello');
    at(2, 'hello chat');
    at(3.5, 'hello chat\n how are you ');
    at(5, '');
    at(10, 'still here');
    at(25, 'still here'); // on screen 15 s: ends after 8 s
    at(26, 'gone');
    at(26.1, 'blink');
    now = since + 30000;
    // The video Source Record made started a second later than UniversalCollab noted.
    fs.writeFileSync(path.join(dir, '2026-12-19 20-15-04 Recording scene.mkv'), '');
    fs.writeFileSync(path.join(dir, '2026-12-19 18-00-00 Recording scene.mkv'), '');
    const r = await t.stop();
    assert.equal(
      r.file,
      path.join(dir, '2026-12-19 20-15-04 Recording scene.srt'),
      'named like the recording'
    );
    assert.equal(r.cues, 5);
    assert.equal(
      nl(fs.readFileSync(r.file, 'utf8')),
      '1\n00:00:01,000 --> 00:00:02,000\nhello\n\n' +
        '2\n00:00:02,000 --> 00:00:03,500\nhello chat\n\n' +
        '3\n00:00:03,500 --> 00:00:05,000\nhello chat\nhow are you\n\n' +
        '4\n00:00:10,000 --> 00:00:18,000\nstill here\n\n' +
        '5\n00:00:26,100 --> 00:00:30,000\nblink\n\n',
      'timed from the start; "gone" (0.1 s) left out; long lines end after 8 s'
    );
    assert.ok(!fs.existsSync(path.join(dir, '2026-12-19 20-15-03 Recording scene.srt')));
    // Nothing said: no file left.
    const quiet = new T.Transcript({
      read: async () => '',
      dir,
      since: since + 3600000,
      now: () => since + 3700000
    });
    quiet.see('', since + 3601000);
    assert.deepEqual(await quiet.stop(), { file: '', cues: 0 });
    assert.ok(!fs.readdirSync(dir).some(f => f.startsWith('2026-12-19 21-15-03')));

    // With OBS: the recording scene starts and stops; the transcript follows it when "Save a transcript" is ticked.
    const filters = {
      'Mic/Aux': { filterKind: C.KIND, filterEnabled: true, filterSettings: { file_output_enable: true } }
    };
    let text = '';
    const calls = [];
    const link = {
      ready: true,
      request: async (t, d = {}) => {
        calls.push(t);
        switch (t) {
          case 'GetVersion':
            return {
              availableRequests: [
                'GetSceneList',
                'GetSourceFilterKindList',
                'GetRecordDirectory',
                'GetSourceFilter',
                'CreateSourceFilter',
                'SetSourceFilterSettings',
                'SetSourceFilterEnabled',
                'GetInputList',
                'GetInputSettings'
              ]
            };
          case 'GetSceneList':
            return { scenes: [{ sceneName: 'Recording' }] };
          case 'GetSourceFilterKindList':
            return { sourceFilterKinds: ['source_record_filter', C.KIND] };
          case 'GetRecordDirectory':
            return { recordDirectory: dir };
          case 'GetSourceFilter': {
            const f = d.sourceName === 'Recording' ? filters.scene : filters[d.sourceName];
            if (!f) throw Object.assign(Error('none'), { obsCode: 600 });
            return f;
          }
          case 'CreateSourceFilter':
            filters.scene = {
              filterKind: d.filterKind,
              filterEnabled: false,
              filterSettings: d.filterSettings
            };
            return {};
          case 'SetSourceFilterSettings':
          case 'SetSourceFilterEnabled':
            return {};
          case 'GetInputList':
            return { inputs: [{ inputName: 'Mic/Aux', inputKind: 'wasapi_input_capture' }] };
          case 'GetInputSettings':
            return { inputSettings: { text } };
        }
        throw Error('unexpected ' + t);
      }
    };
    const c = new OBSControls(link);
    c.available = new Set((await link.request('GetVersion')).availableRequests);
    await c.sceneStart('Recording', 0);
    assert.ok(c.transcript, 'a transcript is written');
    text = 'first words';
    await c.transcript.tick();
    await new Promise(r => setTimeout(r, 400));
    text = '';
    await c.transcript.tick();
    const recFile = T.baseName(c.sceneRec.since);
    await c.sceneStop('Recording');
    assert.equal(c.transcript, null);
    const srt = path.join(dir, recFile + '.srt');
    assert.match(nl(fs.readFileSync(srt, 'utf8')), /^1\n00:00:00,\d{3} --> 00:00:00,\d{3}\nfirst words\n\n$/);
    // "Save a transcript" not ticked: nothing is written.
    filters['Mic/Aux'].filterSettings = {};
    const c2 = new OBSControls(link);
    c2.available = c.available;
    await c2.sceneStart('Recording', 0);
    assert.equal(c2.transcript, undefined);
    await c2.sceneStop('Recording');
    assert.ok(!calls.includes('SetInputSettings'), 'the captions are only read');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(
    'PASS caption transcript: recording-scene .srt from the captions, timed, named like the recording.'
  );
})().catch(e => {
  console.error(e);
  process.exit(1);
});

// Live captions (1.2.0) with the LocalVocal OBS plugin: set up a caption text source and LocalVocal's filter on the
// chosen microphone (language, model, transcript next to recordings), turn captions on and off (clearing the text),
// move the filter to another microphone, add the captions to another scene; a missing plugin is said clearly.
const assert = require('node:assert/strict'),
  path = require('node:path');
const C = require('../DesktopSource/captions.cjs');
const { OBSControls } = require('../DesktopSource/obs-controls.cjs');

function fakeOBS({ installed = true, textKinds = ['text_gdiplus_v3'] } = {}) {
  const calls = [];
  const inputs = [
    { inputName: 'Mic/Aux', inputKind: 'wasapi_input_capture' },
    { inputName: 'Desktop Audio', inputKind: 'wasapi_output_capture' },
    { inputName: 'Elgato 4K Pro', inputKind: 'dshow_input' },
    { inputName: 'Logo', inputKind: 'image_source' }
  ];
  const filters = new Map(); // source -> filter
  const scenes = { Live: [], Chatting: [] };
  let program = 'Live';
  const texts = {};
  let muted = '';
  const err = (code, msg) => Object.assign(Error(msg), { obsCode: code });
  const link = {
    ready: true,
    request: async (t, d = {}) => {
      calls.push([t, d]);
      switch (t) {
        case 'GetVersion':
          return {
            availableRequests: [
              'GetSourceFilterKindList',
              'GetInputList',
              'GetInputKindList',
              'GetVideoSettings',
              'GetCurrentProgramScene',
              'GetRecordDirectory',
              'CreateInput',
              'GetSceneItemId',
              'GetSceneItemList',
              'CreateSceneItem',
              'SetSceneItemTransform',
              'GetSourceFilter',
              'CreateSourceFilter',
              'SetSourceFilterSettings',
              'SetSourceFilterEnabled',
              'RemoveSourceFilter',
              'SetInputSettings',
              'GetInputSettings',
              'GetInputMute',
              'GetSceneList',
              'SetSceneItemEnabled'
            ]
          };
        case 'GetSourceFilterKindList':
          return { sourceFilterKinds: ['color_filter', ...(installed ? [C.KIND] : [])] };
        case 'GetInputList':
          return { inputs };
        case 'GetInputKindList':
          return { inputKinds: ['image_source', ...textKinds] };
        case 'GetVideoSettings':
          return { baseWidth: 1920, baseHeight: 1080 };
        case 'GetCurrentProgramScene':
          return { currentProgramSceneName: program };
        case 'GetRecordDirectory':
          return { recordDirectory: 'D:\\Recordings' };
        case 'CreateInput':
          inputs.push({ inputName: d.inputName, inputKind: d.inputKind });
          texts[d.inputName] = d.inputSettings;
          scenes[d.sceneName].push({ sourceName: d.inputName, sceneItemId: 7 });
          return { sceneItemId: 7 };
        case 'GetSceneItemId':
          return { sceneItemId: scenes[d.sceneName].find(s => s.sourceName === d.sourceName).sceneItemId };
        case 'GetSceneItemList':
          return { sceneItems: scenes[d.sceneName] };
        case 'CreateSceneItem':
          scenes[d.sceneName].push({ sourceName: d.sourceName, sceneItemId: 9 });
          return { sceneItemId: 9 };
        case 'SetSceneItemTransform':
          return {};
        case 'GetSourceFilter': {
          const f = filters.get(d.sourceName);
          if (!f || d.filterName !== C.FILTER) throw err(600, 'No source filter was found by the name.');
          return f;
        }
        case 'CreateSourceFilter':
          if (d.filterKind === C.KIND && !installed) throw err(607, 'kind not supported');
          filters.set(d.sourceName, {
            filterKind: d.filterKind,
            filterEnabled: true,
            filterSettings: d.filterSettings
          });
          return {};
        case 'SetSourceFilterSettings': {
          const f = filters.get(d.sourceName);
          f.filterSettings = { ...f.filterSettings, ...d.filterSettings };
          return {};
        }
        case 'SetSourceFilterEnabled':
          filters.get(d.sourceName).filterEnabled = d.filterEnabled;
          return {};
        case 'RemoveSourceFilter':
          filters.delete(d.sourceName);
          return {};
        case 'GetInputSettings':
          if (!inputs.some(x => x.inputName === d.inputName))
            throw err(600, 'No source was found by the name.');
          return {
            inputKind: (inputs.find(x => x.inputName === d.inputName) || {}).inputKind,
            inputSettings: texts[d.inputName] || {}
          };
        case 'GetInputMute':
          return { inputMuted: d.inputName === muted };
        case 'GetSceneList':
          return { scenes: Object.keys(scenes).map(sceneName => ({ sceneName })) };
        case 'SetSceneItemEnabled':
          scenes[d.sceneName].find(s => s.sceneItemId === d.sceneItemId).sceneItemEnabled =
            d.sceneItemEnabled;
          return {};
        case 'SetInputSettings':
          texts[d.inputName] = { ...texts[d.inputName], ...d.inputSettings };
          return {};
      }
      throw Error('unexpected ' + t);
    }
  };
  return {
    link,
    calls,
    inputs,
    filters,
    scenes,
    texts,
    setProgram: s => (program = s),
    mute: n => (muted = n)
  };
}

(async () => {
  // Choices are checked; models follow language and speed.
  assert.deepEqual(C.choice({ mic: 'Mic/Aux', language: 'xx', quality: 'turbo' }), {
    language: 'en',
    quality: 'fast',
    mic: 'Mic/Aux',
    transcript: false,
    translate: 'off',
    model: 'Whisper Tiny English (74Mb)'
  });
  // Translation: English instead (Whisper, not when you already speak English), or a second line in a language.
  assert.equal(C.choice({ language: 'es', translate: 'english' }).translate, 'english');
  assert.equal(C.choice({ language: 'en', translate: 'english' }).translate, 'off');
  assert.equal(C.choice({ language: 'en', translate: 'fr' }).translate, 'fr');
  assert.equal(C.choice({ language: 'fr', translate: 'fr' }).translate, 'off', 'not into the same language');
  assert.equal(C.choice({ translate: 'klingon' }).translate, 'off');
  let ts = C.filterSettings(C.choice({ language: 'es', translate: 'english' }));
  assert.deepEqual(
    [ts.translate, ts.translate_model, ts.translate_target_language, ts.translate_output],
    [true, 'whisper-based-translation', '__en__', 'none']
  );
  ts = C.filterSettings(C.choice({ language: 'en', translate: 'ja' }));
  assert.deepEqual(
    [ts.translate, ts.translate_model, ts.translate_target_language, ts.translate_output],
    [true, C.TRANSLATE_MODEL, '__ja__', C.TRANSLATED]
  );
  assert.equal(C.filterSettings(C.choice({})).translate, false);
  assert.deepEqual(C.placement(1920, 1080, true), { positionX: 960, positionY: 853, alignment: 8 });
  assert.equal(C.choice({ language: 'es', quality: 'accurate' }).model, 'Whisper Small q5 (181Mb)');
  assert.equal(C.choice({ language: 'en', quality: 'balanced' }).model, 'Whisper Base English q5 (57Mb)');
  // Transcript: an .srt next to the recordings, renamed to match each recording, only while recording.
  const fs = C.filterSettings(C.choice({ mic: 'm', transcript: true }), 'D:\\Rec');
  assert.equal(fs.file_output_enable, true);
  assert.equal(fs.subtitle_output_filename, path.join('D:\\Rec', 'UniversalCollab captions.srt'));
  assert.equal(fs.subtitle_save_srt, true);
  assert.equal(fs.rename_file_to_match_recording, true);
  assert.equal(fs.only_while_recording, true);
  assert.equal(fs.subtitle_sources, C.TEXT);
  assert.equal(
    C.filterSettings(C.choice({ transcript: true }), '').file_output_enable,
    false,
    'no folder: no file'
  );
  assert.deepEqual(C.placement(1920, 1080), { positionX: 960, positionY: 1015, alignment: 8 });

  // Set up: text source made in the current scene at the bottom, filter on the mic, left off until Captions on.
  const o = fakeOBS();
  const c = new OBSControls(o.link);
  let info = await c.handle('captions-info', {});
  assert.deepEqual([info.installed, info.setUp, info.suggested], [true, false, 'Mic/Aux']);
  assert.deepEqual(info.inputs, ['Mic/Aux', 'Desktop Audio', 'Elgato 4K Pro'], 'audio inputs only');
  info = await c.handle('captions-setup', {
    mic: 'Mic/Aux',
    language: 'en',
    quality: 'fast',
    transcript: true
  });
  assert.equal(info.setUp, true);
  assert.equal(info.on, false);
  assert.equal(o.texts[C.TEXT].outline, true);
  assert.equal(o.texts[C.TEXT].valign, 'bottom');
  assert.equal(o.scenes.Live[0].sourceName, C.TEXT);
  const tf = o.calls.find(([t]) => t === 'SetSceneItemTransform')[1];
  assert.equal(tf.sceneItemTransform.alignment, 8);
  const f = o.filters.get('Mic/Aux');
  assert.equal(f.filterKind, C.KIND);
  assert.equal(f.filterSettings.whisper_model_path, 'Whisper Tiny English (74Mb)');
  assert.equal(
    f.filterSettings.subtitle_output_filename,
    path.join('D:\\Recordings', 'UniversalCollab captions.srt')
  );
  assert.equal(f.filterEnabled, false);
  // On / off: the filter; off clears the words on screen.
  await c.handle('captions-on', {});
  assert.equal(f.filterEnabled, true);
  o.texts[C.TEXT].text = 'hello chat';
  assert.deepEqual(await c.handle('captions-toggle', {}), { on: false, mic: 'Mic/Aux' });
  assert.equal(f.filterEnabled, false);
  assert.equal(o.texts[C.TEXT].text, '');
  // Set up again on another mic: the filter moves; the text source is not made twice.
  await c.handle('captions-setup', { mic: 'Elgato 4K Pro', language: 'es', quality: 'balanced' });
  assert.equal(o.filters.has('Mic/Aux'), false);
  assert.equal(o.filters.get('Elgato 4K Pro').filterSettings.whisper_language_select, 'es');
  assert.equal(o.filters.get('Elgato 4K Pro').filterSettings.whisper_model_path, 'Whisper Base q5 (57Mb)');
  assert.equal(o.calls.filter(([t]) => t === 'CreateInput').length, 1);
  // Changing settings keeps captions as they were.
  await c.handle('captions-on', {});
  await c.handle('captions-setup', { mic: 'Elgato 4K Pro', language: 'en' });
  assert.equal(o.filters.get('Elgato 4K Pro').filterEnabled, true);
  // Captions now: the words on screen, on/off, and a muted mic (LocalVocal does not listen to it).
  o.texts[C.TEXT].text = 'hola a todos';
  assert.deepEqual(await c.handle('captions-live', {}), {
    setUp: true,
    on: true,
    text: 'hola a todos',
    translated: '',
    muted: false,
    mic: 'Elgato 4K Pro'
  });
  o.mute('Elgato 4K Pro');
  assert.equal((await c.handle('captions-live', {})).muted, true);
  assert.equal((await new OBSControls(fakeOBS().link).handle('captions-live', {})).setUp, false);
  // Add to another scene, once.
  o.setProgram('Chatting');
  assert.deepEqual(await c.handle('captions-add-scene', {}), { scene: 'Chatting', added: true });
  assert.deepEqual(await c.handle('captions-add-scene', {}), { scene: 'Chatting', added: false });

  // LocalVocal missing: a clear message, nothing created.
  const m = fakeOBS({ installed: false });
  const cm = new OBSControls(m.link);
  assert.equal((await cm.handle('captions-info', {})).installed, false);
  await assert.rejects(cm.handle('captions-setup', { mic: 'Mic/Aux' }), /LocalVocal is not installed in OBS/);
  assert.equal(m.calls.filter(([t]) => t === 'CreateInput').length, 0);
  // Not set up yet: on/off says so. A microphone that is not in OBS is refused.
  await assert.rejects(
    new OBSControls(fakeOBS().link).handle('captions-toggle', {}),
    /Set up live captions first/
  );
  await assert.rejects(
    new OBSControls(fakeOBS().link).handle('captions-setup', { mic: 'Gone' }),
    /no audio source called "Gone"/
  );
  // Linux/macOS OBS: the FreeType text source.
  const l = fakeOBS({ textKinds: ['text_ft2_source_v2'] });
  await new OBSControls(l.link).handle('captions-setup', { mic: 'Mic/Aux' });
  assert.equal(l.calls.find(([t]) => t === 'CreateInput')[1].inputKind, 'text_ft2_source_v2');
  assert.equal(l.texts[C.TEXT].word_wrap, true);

  // A second line in French: its own text source just above the captions, cleared when off, styled with them.
  {
    const o = fakeOBS();
    const c = new OBSControls(o.link);
    await c.handle('captions-setup', { mic: 'Mic/Aux', language: 'en', translate: 'fr' });
    assert(o.texts[C.TRANSLATED], 'translated text source made');
    const tf2 = o.calls
      .filter(([t]) => t === 'SetSceneItemTransform')
      .map(([, d]) => d.sceneItemTransform.positionY);
    assert.deepEqual(tf2, [1015, 853], 'captions at the bottom, the translation just above');
    assert.equal(o.filters.get('Mic/Aux').filterSettings.translate_output, C.TRANSLATED);
    await c.handle('captions-on', {});
    o.texts[C.TRANSLATED].text = 'bonjour le chat';
    o.texts[C.TEXT].text = 'hello chat';
    const lv = await c.handle('captions-live', {});
    assert.deepEqual([lv.text, lv.translated], ['hello chat', 'bonjour le chat']);
    // Reset (catch up): the filter goes off (text cleared) and on again, so LocalVocal's queue is emptied.
    o.texts[C.TEXT].text = 'words from a minute ago';
    const before = o.calls.length;
    assert.deepEqual(await c.handle('captions-reset', {}), { on: true, mic: 'Mic/Aux', reset: true });
    const switched = o.calls
      .slice(before)
      .filter(([t]) => t === 'SetSourceFilterEnabled')
      .map(([, d]) => d.filterEnabled);
    assert.deepEqual(switched, [false, true]);
    assert.equal(o.texts[C.TEXT].text, '', 'the old words are cleared');
    assert.equal(o.filters.get('Mic/Aux').filterEnabled, true);
    await c.handle('captions-off', {});
    assert.deepEqual([o.texts[C.TEXT].text, o.texts[C.TRANSLATED].text], ['', '']);
    await assert.rejects(c.handle('captions-reset', {}), /Captions are off, so there is nothing to reset/);
    await c.handle('captions-style-set', { color: '#00ffff' });
    assert.equal(o.texts[C.TRANSLATED].color, 0xffff00, 'the translated line has the same look');
    o.setProgram('Chatting');
    await c.handle('captions-add-scene', {});
    assert.deepEqual(
      o.scenes.Chatting.map(x => x.sourceName),
      [C.TEXT, C.TRANSLATED]
    );
  }
  // LocalVocal's own "LocalVocal Subtitles" box (made by LocalVocal as its filter loads) is hidden in every scene,
  // not deleted, once the captions write into UniversalCollab's text; nothing is done before captions are set up.
  {
    const o = fakeOBS();
    const c = new OBSControls(o.link);
    o.inputs.push({ inputName: C.LOCALVOCAL_TEXT, inputKind: 'text_gdiplus_v3' });
    o.scenes.Live.push({ sourceName: C.LOCALVOCAL_TEXT, sceneItemId: 21, sceneItemEnabled: true });
    o.scenes.Chatting.push({ sourceName: C.LOCALVOCAL_TEXT, sceneItemId: 22, sceneItemEnabled: true });
    assert.deepEqual(await c.handle('captions-hide-duplicate', {}), { hidden: [] }, 'not set up: left alone');
    assert.equal(o.scenes.Live.at(-1).sceneItemEnabled, true);
    await c.handle('captions-setup', { mic: 'Mic/Aux' });
    assert.deepEqual(
      [o.scenes.Live, o.scenes.Chatting].map(
        s => s.find(x => x.sourceName === C.LOCALVOCAL_TEXT).sceneItemEnabled
      ),
      [false, false],
      'hidden as captions are set up'
    );
    o.scenes.Live.find(x => x.sourceName === C.LOCALVOCAL_TEXT).sceneItemEnabled = true;
    assert.deepEqual(await new OBSControls(o.link).handle('captions-hide-duplicate', {}), {
      hidden: ['Live']
    });
    assert.ok(
      o.inputs.some(x => x.inputName === C.LOCALVOCAL_TEXT),
      'not deleted'
    );
    assert.ok(!o.calls.some(([t]) => t === 'RemoveInput' || t === 'RemoveSceneItem'));
    // Captions written somewhere else (the user chose LocalVocal's own box): left alone.
    o.filters.get('Mic/Aux').filterSettings.subtitle_sources = C.LOCALVOCAL_TEXT;
    o.scenes.Live.find(x => x.sourceName === C.LOCALVOCAL_TEXT).sceneItemEnabled = true;
    assert.deepEqual(await new OBSControls(o.link).handle('captions-hide-duplicate', {}), { hidden: [] });
  }
  // Look: checked choices, OBS colours (Windows 0xBBGGRR, FreeType 0xAABBGGRR), applied to the text source.
  assert.deepEqual(C.style({ font: 'Wingdings', size: 999, color: 'red', backgroundOpacity: -5 }), {
    ...C.STYLE_DEFAULT,
    size: 160,
    backgroundOpacity: 0
  });
  assert.equal(C.toBGR('#ff8000'), 0x0080ff);
  assert.equal(C.fromBGR(0x0080ff), '#ff8000');
  const win = C.styleSettings(
    'text_gdiplus_v3',
    C.style({ color: '#ffd700', background: true, backgroundOpacity: 70, size: 72 })
  );
  assert.equal(win.color, 0x00d7ff);
  assert.equal(win.bk_opacity, 70);
  assert.equal(win.outline_size, 8);
  assert.deepEqual(win.font, { face: 'Arial', size: 72, style: 'Bold', flags: 1 });
  assert.equal(C.styleSettings('text_gdiplus_v3', C.style({})).bk_opacity, 0, 'no box unless chosen');
  assert.equal(C.styleSettings('text_ft2_source_v2', C.style({ color: '#00ff00' })).color1, 0xff00ff00);
  {
    const o = fakeOBS();
    const c = new OBSControls(o.link);
    await assert.rejects(c.handle('captions-style', {}), /Set up live captions first/);
    await c.handle('captions-setup', { mic: 'Mic/Aux' });
    const before = await c.handle('captions-style', {});
    assert.deepEqual(
      [before.font, before.size, before.color, before.outline, before.canBackground],
      ['Arial', 56, '#ffffff', true, true]
    );
    const after = await c.handle('captions-style-set', {
      font: 'Impact',
      size: 64,
      color: '#ffd700',
      background: true,
      backgroundOpacity: 50
    });
    assert.equal(after.font, 'Impact');
    assert.equal(o.texts[C.TEXT].font.face, 'Impact');
    assert.equal(o.texts[C.TEXT].color, 0x00d7ff);
    assert.equal(o.texts[C.TEXT].bk_opacity, 50);
    assert.equal(o.texts[C.TEXT].text, '', 'the words are left alone');
    const read = await c.handle('captions-style', {});
    assert.deepEqual(
      [read.font, read.size, read.color, read.background, read.backgroundOpacity],
      ['Impact', 64, '#ffd700', true, 50]
    );
  }

  console.log(
    'PASS live captions: LocalVocal set up on the mic, text source placed, on/off, moved, missing plugin.'
  );
})().catch(e => {
  console.error(e);
  process.exit(1);
});

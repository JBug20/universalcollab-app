'use strict';
// Live captions (1.2.0) with the LocalVocal OBS plugin (locaal-ai/obs-localvocal): speech to text on this PC with
// OpenAI's Whisper, written into an OBS Text source, so the captions are part of the picture on every platform and
// in recordings and clips. UniversalCollab sets it up through obs-websocket:
// - a Text source "UniversalCollab captions" (bottom centre, large white text with a black outline), added to the
//   current scene;
// - LocalVocal's filter "UniversalCollab captions" on the chosen microphone, writing into that source, with the
//   chosen language and model, and optionally a transcript (.srt) next to the recordings, renamed to match each
//   recording;
// - Captions on / off: the filter switched on or off; the text is cleared when off.
// LocalVocal has no obs-websocket requests of its own: everything is its filter's settings.
const path = require('node:path');

const KIND = 'transcription_filter_audio_filter';
const FILTER = 'UniversalCollab captions';
const TEXT = 'UniversalCollab captions';
const PAGE =
  'https://obsproject.com/forum/resources/localvocal-local-live-captions-translation-on-the-go.1769/';
const TEXT_KINDS = ['text_gdiplus_v3', 'text_gdiplus_v2', 'text_ft2_source_v2'];
// Whisper models by speed: Tiny English is included with LocalVocal; others are downloaded by OBS the first time
// (OBS shows the download). Multilingual models for any language other than English.
const MODELS = {
  en: {
    fast: 'Whisper Tiny English (74Mb)',
    balanced: 'Whisper Base English q5 (57Mb)',
    accurate: 'Whisper Small English q5 (181Mb)'
  },
  other: {
    fast: 'Whisper Tiny (74Mb)',
    balanced: 'Whisper Base q5 (57Mb)',
    accurate: 'Whisper Small q5 (181Mb)'
  }
};
// Translation (LocalVocal): 'english' uses Whisper's own translation into English (no download; it replaces the
// captions); a language code adds a second line in that language with the M2M-100 model (OBS downloads it the
// first time, about 500 MB), in its own text source just above the captions.
const TRANSLATED = 'UniversalCollab captions (translated)';
const LOCALVOCAL_TEXT = 'LocalVocal Subtitles';
const TRANSLATE_MODEL = 'M2M-100 418M (495Mb)';
const TRANSLATE_TO = [
  'en',
  'es',
  'fr',
  'de',
  'it',
  'pt',
  'nl',
  'pl',
  'ru',
  'uk',
  'tr',
  'ja',
  'ko',
  'zh',
  'ar',
  'hi'
];
const LANGUAGES = [
  'en',
  'auto',
  'es',
  'fr',
  'de',
  'it',
  'pt',
  'nl',
  'pl',
  'ru',
  'uk',
  'tr',
  'ja',
  'ko',
  'zh',
  'ar',
  'hi'
];

// What the window may ask for, checked.
function choice(i = {}) {
  const language = LANGUAGES.includes(i.language) ? i.language : 'en';
  const quality = ['fast', 'balanced', 'accurate'].includes(i.quality) ? i.quality : 'fast';
  const mic = typeof i.mic === 'string' && i.mic.trim() && i.mic.length <= 256 ? i.mic : '';
  const translate =
    i.translate === 'english' && language !== 'en'
      ? 'english'
      : TRANSLATE_TO.includes(i.translate) && i.translate !== language
        ? i.translate
        : 'off';
  return {
    language,
    quality,
    mic,
    translate,
    transcript: i.transcript === true,
    model: MODELS[language === 'en' ? 'en' : 'other'][quality]
  };
}

// The filter's settings for a choice. recordDir: OBS's recordings folder (for the transcript).
function filterSettings(c, recordDir = '') {
  return {
    subtitle_sources: TEXT,
    whisper_model_path: c.model,
    whisper_language_select: c.language,
    process_while_muted: false,
    caption_to_stream: false,
    ...(c.translate === 'english'
      ? {
          translate: true,
          translate_model: 'whisper-based-translation',
          translate_target_language: '__en__',
          translate_output: 'none'
        }
      : c.translate && c.translate !== 'off'
        ? {
            translate: true,
            translate_model: TRANSLATE_MODEL,
            translate_target_language: '__' + c.translate + '__',
            translate_output: TRANSLATED,
            translate_only_full_sentences: true
          }
        : { translate: false }),
    buffered_output: true,
    buffer_num_lines: 2,
    buffer_num_chars_per_line: 42,
    file_output_enable: !!(c.transcript && recordDir),
    ...(c.transcript && recordDir
      ? {
          subtitle_output_filename: path.join(recordDir, 'UniversalCollab captions.srt'),
          subtitle_save_srt: true,
          truncate_output_file: false,
          rename_file_to_match_recording: true,
          only_while_recording: true
        }
      : {})
  };
}

// The caption text's look for each text source kind, and where it goes on a canvas of w × h.
function textSettings(kind, w = 1920) {
  const width = Math.round(w * 0.8);
  if (kind === 'text_ft2_source_v2')
    return {
      text: '',
      font: { face: 'Sans Serif', size: 56, style: 'Bold', flags: 1 },
      outline: true,
      drop_shadow: false,
      word_wrap: true,
      custom_width: width,
      color1: 0xffffffff,
      color2: 0xffffffff
    };
  return {
    text: '',
    font: { face: 'Arial', size: 56, style: 'Bold', flags: 1 },
    color: 0xffffff,
    outline: true,
    outline_size: 6,
    outline_color: 0x000000,
    align: 'center',
    valign: 'bottom',
    extents: true,
    extents_cx: width,
    extents_cy: 170,
    extents_wrap: true
  };
}
function placement(w = 1920, h = 1080, above = false) {
  // Bottom centre (OBS alignment: 8 = bottom, centred left to right), above the bottom edge; the translated line
  // just above the captions.
  return {
    positionX: Math.round(w / 2),
    positionY: Math.round(h - h * 0.06 - (above ? h * 0.15 : 0)),
    alignment: 8
  };
}

// The look of the captions (Tools → Live captions → Look), checked: font from a list, size, colours as #rrggbb,
// outline, and a background box behind the words (Windows text source only).
const FONTS = [
  'Arial',
  'Segoe UI',
  'Verdana',
  'Tahoma',
  'Trebuchet MS',
  'Calibri',
  'Impact',
  'Comic Sans MS',
  'Consolas',
  'Sans Serif'
];
const STYLE_DEFAULT = {
  font: 'Arial',
  size: 56,
  bold: true,
  color: '#ffffff',
  outline: true,
  outlineColor: '#000000',
  background: false,
  backgroundColor: '#000000',
  backgroundOpacity: 60
};
const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);
function style(i = {}) {
  const n = (v, min, max, d) =>
    Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : d;
  return {
    font: FONTS.includes(i.font) ? i.font : STYLE_DEFAULT.font,
    size: n(i.size, 20, 160, STYLE_DEFAULT.size),
    bold: i.bold !== false,
    color: hex(i.color, STYLE_DEFAULT.color),
    outline: i.outline !== false,
    outlineColor: hex(i.outlineColor, STYLE_DEFAULT.outlineColor),
    background: i.background === true,
    backgroundColor: hex(i.backgroundColor, STYLE_DEFAULT.backgroundColor),
    backgroundOpacity: n(i.backgroundOpacity, 0, 100, STYLE_DEFAULT.backgroundOpacity)
  };
}
// #rrggbb ⇄ OBS colours: the Windows text source uses 0xBBGGRR; FreeType uses 0xAABBGGRR.
const toBGR = h => {
  const v = parseInt(h.slice(1), 16);
  return ((v & 0xff) << 16) | (v & 0xff00) | ((v >> 16) & 0xff);
};
const fromBGR = n => {
  const v = Number(n) >>> 0;
  const r = v & 0xff,
    g = (v >> 8) & 0xff,
    b = (v >> 16) & 0xff;
  return '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
};
// OBS text source settings for a look (only what the look changes).
function styleSettings(kind, s) {
  const font = { face: s.font, size: s.size, style: s.bold ? 'Bold' : 'Regular', flags: s.bold ? 1 : 0 };
  if (kind === 'text_ft2_source_v2') {
    const c = (0xff000000 | toBGR(s.color)) >>> 0;
    return { font, color1: c, color2: c, outline: s.outline };
  }
  return {
    font,
    color: toBGR(s.color),
    opacity: 100,
    outline: s.outline,
    outline_size: Math.max(2, Math.round(s.size / 9)),
    outline_color: toBGR(s.outlineColor),
    outline_opacity: 100,
    bk_color: toBGR(s.backgroundColor),
    bk_opacity: s.background ? s.backgroundOpacity : 0
  };
}
// The look a text source has now (for the window), from its settings.
function styleOf(kind, t = {}) {
  const f = t.font || {};
  const base = {
    ...STYLE_DEFAULT,
    font: FONTS.includes(f.face) ? f.face : STYLE_DEFAULT.font,
    size: Number(f.size) || STYLE_DEFAULT.size,
    bold: f.flags === undefined ? STYLE_DEFAULT.bold : !!(f.flags & 1)
  };
  if (kind === 'text_ft2_source_v2')
    return {
      ...base,
      color: t.color1 !== undefined ? fromBGR(t.color1) : base.color,
      outline: t.outline !== false,
      background: false
    };
  return {
    ...base,
    color: t.color !== undefined ? fromBGR(t.color) : base.color,
    outline: t.outline !== false,
    outlineColor: t.outline_color !== undefined ? fromBGR(t.outline_color) : base.outlineColor,
    background: Number(t.bk_opacity) > 0,
    backgroundColor: t.bk_color !== undefined ? fromBGR(t.bk_color) : base.backgroundColor,
    backgroundOpacity: Number(t.bk_opacity) > 0 ? Number(t.bk_opacity) : base.backgroundOpacity
  };
}

class Captions {
  // call: (requestType, data) → Promise (OBSControls.call).
  constructor(call) {
    this.call = call;
    this.where = ''; // the microphone the filter was put on
  }
  async installed() {
    try {
      const { sourceFilterKinds } = await this.call('GetSourceFilterKindList');
      return sourceFilterKinds.includes(KIND);
    } catch {
      return null; // older obs-websocket: unknown until set up
    }
  }
  async filterOn(mic) {
    try {
      const f = await this.call('GetSourceFilter', { sourceName: mic, filterName: FILTER });
      return f.filterKind === KIND ? f : null;
    } catch {
      return null;
    }
  }
  // Microphones and other audio inputs to choose from, and which one has the captions filter.
  async info(i = {}) {
    const { inputs } = await this.call('GetInputList');
    const audio = [];
    let where = '',
      enabled = false,
      model = '';
    for (const input of inputs) {
      const k = input.inputKind || '';
      if (
        !/input_capture|output_capture|dshow|pulse|alsa|coreaudio|jack|wasapi|ffmpeg_source|v4l2|av_capture/.test(
          k
        )
      )
        continue;
      audio.push(input.inputName);
      const f = await this.filterOn(input.inputName);
      if (f && !where) {
        where = input.inputName;
        enabled = !!f.filterEnabled;
        model = f.filterSettings?.whisper_model_path || '';
      }
    }
    this.where = where;
    const text = inputs.some(x => x.inputName === TEXT);
    const mic = choice(i).mic;
    return {
      installed: await this.installed(),
      inputs: audio,
      suggested: mic && audio.includes(mic) ? mic : audio.find(n => /mic/i.test(n)) || audio[0] || '',
      setUp: !!where && text,
      on: enabled,
      mic: where,
      model,
      textSource: text,
      page: PAGE
    };
  }
  // Creates or updates the caption text source and the filter for this choice. Captions stay as they were (on/off).
  async setup(i = {}, recordDir = '') {
    const c = choice(i);
    if (!c.mic) throw Error('Choose the microphone to caption.');
    if ((await this.installed()) === false)
      throw Error(
        'LocalVocal is not installed in OBS. Get it (Tools → Live captions → Get LocalVocal), then restart OBS.'
      );
    const { inputs } = await this.call('GetInputList');
    if (!inputs.some(x => x.inputName === c.mic))
      throw Error('OBS has no audio source called "' + c.mic + '".');
    // The text source, in the current scene, at the bottom; for a second-language line, another just above it,
    // with the same look.
    const video = await this.call('GetVideoSettings');
    const { currentProgramSceneName: scene } = await this.call('GetCurrentProgramScene');
    const make = async (name, above) => {
      if (inputs.some(x => x.inputName === name)) return;
      const { inputKinds } = await this.call('GetInputKindList', { unversioned: false });
      const kind = TEXT_KINDS.find(k => inputKinds.includes(k));
      if (!kind) throw Error('This OBS has no Text source.');
      let look = {};
      if (above)
        look = await this.getStyle().then(
          st => styleSettings(kind, style(st)),
          () => ({})
        );
      await this.call('CreateInput', {
        sceneName: scene,
        inputName: name,
        inputKind: kind,
        inputSettings: { ...textSettings(kind, video.baseWidth), ...look },
        sceneItemEnabled: true
      });
      const { sceneItemId } = await this.call('GetSceneItemId', { sceneName: scene, sourceName: name });
      await this.call('SetSceneItemTransform', {
        sceneName: scene,
        sceneItemId,
        sceneItemTransform: placement(video.baseWidth, video.baseHeight, above)
      });
    };
    await make(TEXT, false);
    if (c.translate !== 'off' && c.translate !== 'english') await make(TRANSLATED, true);
    // The filter: moved if another microphone was chosen.
    const before = (await this.info(i)).mic;
    if (before && before !== c.mic)
      await this.call('RemoveSourceFilter', { sourceName: before, filterName: FILTER }).catch(() => {});
    const settings = filterSettings(c, recordDir);
    if (await this.filterOn(c.mic))
      await this.call('SetSourceFilterSettings', {
        sourceName: c.mic,
        filterName: FILTER,
        filterSettings: settings,
        overlay: true
      });
    else {
      try {
        await this.call('CreateSourceFilter', {
          sourceName: c.mic,
          filterName: FILTER,
          filterKind: KIND,
          filterSettings: settings
        });
      } catch (e) {
        if (e.obsCode === 607) throw Error('LocalVocal is not installed in OBS. Get it, then restart OBS.');
        if (e.obsCode === 601)
          throw Error('"' + c.mic + '" already has a filter called "' + FILTER + '" that is not LocalVocal.');
        throw e;
      }
      // New filters start off until Captions on.
      await this.call('SetSourceFilterEnabled', {
        sourceName: c.mic,
        filterName: FILTER,
        filterEnabled: false
      });
    }
    this.where = c.mic;
    // LocalVocal may add its own "LocalVocal Subtitles" box as the filter loads: hide it now and once more shortly.
    await this.hideDuplicate().catch(() => {});
    setTimeout(() => this.hideDuplicate().catch(() => {}), 2000).unref?.();
    return this.info(i);
  }
  // Puts the caption text into the current scene if it is not there (e.g. after switching scenes).
  async addToScene() {
    const { currentProgramSceneName: scene } = await this.call('GetCurrentProgramScene');
    const { sceneItems } = await this.call('GetSceneItemList', { sceneName: scene });
    const { inputs } = await this.call('GetInputList');
    const video = await this.call('GetVideoSettings');
    let added = false;
    for (const [name, above] of [
      [TEXT, false],
      [TRANSLATED, true]
    ]) {
      if (sceneItems.some(s => s.sourceName === name) || !inputs.some(x => x.inputName === name)) continue;
      const { sceneItemId } = await this.call('CreateSceneItem', {
        sceneName: scene,
        sourceName: name,
        sceneItemEnabled: true
      });
      await this.call('SetSceneItemTransform', {
        sceneName: scene,
        sceneItemId,
        sceneItemTransform: placement(video.baseWidth, video.baseHeight, above)
      });
      added = true;
    }
    return { scene, added };
  }
  async set(on) {
    const mic = this.where || (await this.info()).mic;
    if (!mic) throw Error('Set up live captions first (Tools → Live captions).');
    await this.call('SetSourceFilterEnabled', { sourceName: mic, filterName: FILTER, filterEnabled: !!on });
    // Off: the last words do not stay on screen.
    if (!on)
      for (const inputName of [TEXT, TRANSLATED])
        await this.call('SetInputSettings', { inputName, inputSettings: { text: '' }, overlay: true }).catch(
          () => {}
        );
    return { on: !!on, mic };
  }
  // For the recording scene's transcript (caption-transcript.cjs): is "Save a transcript" ticked (the filter writes
  // a transcript file), and the caption text on screen now.
  async transcriptWanted() {
    const mic = this.where || (await this.info()).mic;
    const f = mic && (await this.filterOn(mic));
    return f?.filterSettings?.file_output_enable === true;
  }
  async currentText() {
    const r = await this.call('GetInputSettings', { inputName: TEXT });
    return typeof r?.inputSettings?.text === 'string' ? r.inputSettings.text : '';
  }
  // LocalVocal makes its own Text source "LocalVocal Subtitles" whenever one of its filters loads and that source is
  // missing, and puts it in the current scene: a second caption box next to "UniversalCollab captions". When the
  // captions filter writes into UniversalCollab's text, that source is hidden in every scene. It is not deleted:
  // LocalVocal would only make it again the next time OBS starts.
  async hideDuplicate() {
    const { inputs } = await this.call('GetInputList');
    if (!inputs.some(x => x.inputName === LOCALVOCAL_TEXT)) return { hidden: [] };
    const mic = this.where || (await this.info()).mic;
    const f = mic && (await this.filterOn(mic));
    if (![TEXT, TRANSLATED].includes(f?.filterSettings?.subtitle_sources)) return { hidden: [] };
    const hidden = [];
    const { scenes } = await this.call('GetSceneList');
    for (const { sceneName } of scenes) {
      const { sceneItems } = await this.call('GetSceneItemList', { sceneName }).catch(() => ({
        sceneItems: []
      }));
      for (const s of sceneItems)
        if (s.sourceName === LOCALVOCAL_TEXT && s.sceneItemEnabled) {
          await this.call('SetSceneItemEnabled', {
            sceneName,
            sceneItemId: s.sceneItemId,
            sceneItemEnabled: false
          });
          hidden.push(sceneName);
        }
    }
    return { hidden };
  }
  // Reset (catch up): when LocalVocal cannot keep up with speech, its queue grows and the captions fall further and
  // further behind. Switching its filter off and on empties the queue; the text on screen is cleared meanwhile.
  async reset() {
    const mic = this.where || (await this.info()).mic;
    if (!mic) throw Error('Set up live captions first (Tools → Live captions).');
    if (!(await this.filterOn(mic))?.filterEnabled)
      throw Error('Captions are off, so there is nothing to reset.');
    await this.set(false);
    await new Promise(r => setTimeout(r, 400));
    await this.call('SetSourceFilterEnabled', { sourceName: mic, filterName: FILTER, filterEnabled: true });
    return { on: true, mic, reset: true };
  }
  // What the captions say right now, for Tools → Live captions: the text LocalVocal last wrote, whether captions
  // are on, and whether the microphone is muted in OBS (LocalVocal does not listen to a muted microphone).
  async live() {
    const mic = this.where || (await this.info()).mic;
    if (!mic) return { setUp: false, on: false, text: '', muted: false, mic: '' };
    const f = await this.filterOn(mic);
    const text = await this.call('GetInputSettings', { inputName: TEXT })
      .then(r => String(r.inputSettings?.text || '').slice(0, 500))
      .catch(() => '');
    const muted = await this.call('GetInputMute', { inputName: mic })
      .then(r => !!r.inputMuted)
      .catch(() => false);
    const translating =
      f?.filterSettings?.translate === true && f.filterSettings.translate_output === TRANSLATED;
    const translated = translating
      ? await this.call('GetInputSettings', { inputName: TRANSLATED })
          .then(r => String(r.inputSettings?.text || '').slice(0, 500))
          .catch(() => '')
      : '';
    return { setUp: !!f, on: !!f?.filterEnabled, text, translated, muted, mic };
  }
  // The captions' look: read from the text source, and changed there (OBS shows the change straight away).
  async getStyle() {
    const r = await this.call('GetInputSettings', { inputName: TEXT }).catch(() => null);
    if (!r) throw Error('Set up live captions first (Tools → Live captions).');
    return { ...styleOf(r.inputKind, r.inputSettings), canBackground: r.inputKind !== 'text_ft2_source_v2' };
  }
  async setStyle(i = {}) {
    const r = await this.call('GetInputSettings', { inputName: TEXT }).catch(() => null);
    if (!r) throw Error('Set up live captions first (Tools → Live captions).');
    const s = style(i);
    await this.call('SetInputSettings', {
      inputName: TEXT,
      inputSettings: styleSettings(r.inputKind, s),
      overlay: true
    });
    // The translated line looks the same.
    await this.call('SetInputSettings', {
      inputName: TRANSLATED,
      inputSettings: styleSettings(r.inputKind, s),
      overlay: true
    }).catch(() => {});
    return { ...s, canBackground: r.inputKind !== 'text_ft2_source_v2' };
  }
  async toggle() {
    const i = await this.info();
    if (!i.mic) throw Error('Set up live captions first (Tools → Live captions).');
    return this.set(!i.on);
  }
}

module.exports = {
  Captions,
  TRANSLATED,
  LOCALVOCAL_TEXT,
  TRANSLATE_TO,
  TRANSLATE_MODEL,
  style,
  styleSettings,
  styleOf,
  toBGR,
  fromBGR,
  FONTS,
  STYLE_DEFAULT,
  choice,
  filterSettings,
  textSettings,
  placement,
  KIND,
  FILTER,
  TEXT,
  PAGE,
  MODELS,
  LANGUAGES
};

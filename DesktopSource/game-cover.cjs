'use strict';
// Game cover (1.2.0): hides the Steam overlay on a 2-PC setup. On the gaming PC the overlay is drawn into the game's
// picture, so it reaches the capture card (e.g. Elgato 4K Pro) already mixed in and cannot be cut out here. Instead,
// the game helper on the gaming PC (game-pc.cjs) says when the overlay opens and closes, and the game is covered
// meanwhile:
// - the cover: every source in the scene on air whose name starts with "UniversalCollab game cover" is shown (Tools
//   → Gaming PC helper → Add the cover makes a dark full-screen colour with "One moment…" on top; any source of your
//   own named like that, e.g. a BRB image, works too);
// - no cover in that scene: the chosen capture source is hidden instead (its sound stops too while hidden).
// Shown and hidden instantly (no transition). Closing puts back exactly what was changed.
const COVER = 'UniversalCollab game cover';
const COVER_TEXT = 'UniversalCollab game cover text';
const COLOR_KINDS = ['color_source_v3', 'color_source_v2', 'color_source'];
const TEXT_KINDS = ['text_gdiplus_v3', 'text_gdiplus_v2', 'text_ft2_source_v2'];
const isCover = n => typeof n === 'string' && n.startsWith(COVER);

function textSettings(kind, text, h = 1080) {
  const size = Math.round(h * 0.07);
  if (kind === 'text_ft2_source_v2')
    return {
      text,
      font: { face: 'Sans Serif', size, style: 'Bold', flags: 1 },
      color1: 0xffffffff,
      color2: 0xffffffff
    };
  return {
    text,
    font: { face: 'Arial', size, style: 'Bold', flags: 1 },
    color: 0xffffff,
    align: 'center',
    valign: 'center'
  };
}
const cleanText = t =>
  String(t ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, 80) || 'One moment…';

class GameCover {
  constructor(call) {
    this.call = call;
    this.changed = []; // [{ sceneName, sceneItemId, enabled }] what to put back
    this.on = false;
  }
  async programScene() {
    return (await this.call('GetCurrentProgramScene')).currentProgramSceneName;
  }
  // Covers (on) or uncovers the game. hide: the capture source to hide when the scene has no cover.
  async set(on, hide = '') {
    if (!on) return this.uncover();
    if (this.on) return { covered: true, how: this.how };
    const sceneName = await this.programScene();
    const { sceneItems } = await this.call('GetSceneItemList', { sceneName });
    let items = sceneItems.filter(s => isCover(s.sourceName));
    let enabled = true;
    this.how = 'cover';
    if (!items.length) {
      items = hide ? sceneItems.filter(s => s.sourceName === hide) : [];
      enabled = false;
      this.how = 'hide';
    }
    if (!items.length)
      throw Error(
        'Nothing to cover the game with in the scene "' +
          sceneName +
          '": add the cover (Tools → Gaming PC helper → Add the cover to this scene) or choose the capture source to hide.'
      );
    this.on = true;
    this.changed = items.map(s => ({ sceneName, sceneItemId: s.sceneItemId, enabled: s.sceneItemEnabled }));
    await Promise.all(
      items.map(s =>
        this.call('SetSceneItemEnabled', { sceneName, sceneItemId: s.sceneItemId, sceneItemEnabled: enabled })
      )
    );
    return { covered: true, how: this.how, sceneName };
  }
  async uncover() {
    const changed = this.changed;
    this.changed = [];
    this.on = false;
    await Promise.all(
      changed.map(c =>
        this.call('SetSceneItemEnabled', {
          sceneName: c.sceneName,
          sceneItemId: c.sceneItemId,
          sceneItemEnabled: c.enabled
        }).catch(() => {})
      )
    );
    return { covered: false };
  }
  // Adds the cover to a scene (the one on air by default): a dark colour over the whole canvas with a line of text,
  // on top of everything, hidden until the overlay opens. Existing cover sources are reused.
  async setup(i = {}) {
    const sceneName = i.sceneName || (await this.programScene());
    const text = cleanText(i.text);
    const [{ inputKinds }, video, { sceneItems }] = await Promise.all([
      this.call('GetInputKindList', { unversioned: false }),
      this.call('GetVideoSettings'),
      this.call('GetSceneItemList', { sceneName })
    ]);
    const w = video.baseWidth,
      h = video.baseHeight;
    const colorKind = COLOR_KINDS.find(k => inputKinds.includes(k));
    const textKind = TEXT_KINDS.find(k => inputKinds.includes(k));
    if (!colorKind || !textKind) throw Error('This OBS cannot make colour or text sources.');
    const place = async (inputName, inputKind, inputSettings, transform) => {
      let item = sceneItems.find(s => s.sourceName === inputName);
      if (!item) {
        try {
          await this.call('CreateInput', {
            sceneName,
            inputName,
            inputKind,
            inputSettings,
            sceneItemEnabled: false
          });
        } catch (e) {
          if (e.obsCode !== 601) throw e; // exists already (in another scene): add it here
          await this.call('CreateSceneItem', { sceneName, sourceName: inputName, sceneItemEnabled: false });
          await this.call('SetInputSettings', { inputName, inputSettings });
        }
      } else await this.call('SetInputSettings', { inputName, inputSettings });
      const { sceneItemId } = await this.call('GetSceneItemId', { sceneName, sourceName: inputName });
      await this.call('SetSceneItemTransform', { sceneName, sceneItemId, sceneItemTransform: transform });
      await this.call('SetSceneItemEnabled', { sceneName, sceneItemId, sceneItemEnabled: false });
      return sceneItemId;
    };
    const colorId = await place(
      COVER,
      colorKind,
      { color: 0xff181210, width: w, height: h },
      { positionX: 0, positionY: 0, alignment: 5, scaleX: 1, scaleY: 1 }
    );
    const textId = await place(COVER_TEXT, textKind, textSettings(textKind, text, h), {
      positionX: Math.round(w / 2),
      positionY: Math.round(h / 2),
      alignment: 0,
      scaleX: 1,
      scaleY: 1
    });
    // On top of everything: the colour, then the text above it.
    const top = (await this.call('GetSceneItemList', { sceneName })).sceneItems.length - 1;
    await this.call('SetSceneItemIndex', { sceneName, sceneItemId: colorId, sceneItemIndex: top });
    await this.call('SetSceneItemIndex', { sceneName, sceneItemId: textId, sceneItemIndex: top });
    return { sceneName, text };
  }
  // Which capture source to hide when there is no cover: the inputs, with a likely capture card first.
  async sources() {
    const { inputs } = await this.call('GetInputList');
    const likely = /elgato|capture|4k|hd60|game|cam link|avermedia|video/i;
    const video = inputs
      .filter(x =>
        /dshow_input|av_capture_input|v4l2_input|game_capture|window_capture|monitor_capture|ffmpeg_source|decklink/i.test(
          x.inputKind
        )
      )
      .map(x => x.inputName);
    const guess =
      video.find(n => /elgato|4k|capture card|hd60/i.test(n)) || video.find(n => likely.test(n)) || '';
    return { sources: video, guess };
  }
}

module.exports = { GameCover, COVER, COVER_TEXT, isCover, cleanText };

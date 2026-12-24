import GUI from 'lil-gui';
import { copyText } from './ui';
import { SCENARIOS, type Scenario } from '../render/sky';
import { defaults, quality, type Quality, saveTuning, setQuality, tuning } from '../tuning';

/** Live tuning, for finding the right feel while playing. Toggle with T. */
export function createPanel(on: { sky: (s: Scenario) => void; traffic: () => void; toast: (t: string) => void }) {
  const gui = new GUI({ title: 'Tuning (T)', width: 290 });
  const folder = (name: string, rows: [keyof typeof defaults, string, number, number, number][]) => {
    const f = gui.addFolder(name);
    for (const [key, label, min, max, step] of rows) f.add(tuning, key, min, max, step).name(label);
    return f;
  };
  folder('Speed', [['power', 'Engine power', 0.4, 2, 0.05], ['topSpeedDrag', 'Air drag', 0.2, 0.8, 0.02], ['brakes', 'Brakes', 0.5, 1.6, 0.05], ['grip', 'Grip', 0.9, 2.5, 0.05], ['tractionControl', 'Traction control', 0, 1, 0.05]]);
  folder('Steering', [['maxLean', 'Max lean', 20, 58, 1], ['leanShown', 'Visible lean', 0.3, 1.2, 0.05], ['leanFlow', 'Lean smoothness (low = soft)', 3, 20, 0.5], ['steerSpeed', 'Key response', 0.5, 4, 0.1], ['leanSpeed', 'Lean speed', 3, 24, 0.5], ['steerGain', 'Turn sharpness', 0.8, 6, 0.1], ['sideSpeed', 'Sideways speed', 4, 25, 1], ['straighten', 'Self-straighten', 0, 2.5, 0.1], ['curveAssist', 'Bend assist', 0, 1, 0.05]]);
  folder('Tricks', [['wheelieLimit', 'Wheelie limit', 0, 40, 1], ['stoppieLimit', 'Stoppie limit', 0, 30, 1]]);
  folder('Camera', [['fov', 'Field of view', 55, 100, 1], ['fovSpeed', 'Widen with speed', 0, 35, 1], ['cameraLean', 'Horizon tilt', 0, 1, 0.05], ['shake', 'Shake', 0, 2.5, 0.05], ['motionBlur', 'Motion blur', 0, 2, 0.1], ['lens', 'Lens bend', 0, 2, 0.1]]);
  folder('World', [['traffic', 'Traffic amount', 0, 2.5, 0.1], ['trafficSpeed', 'Traffic speed', 0.3, 1.5, 0.05], ['slowmo', 'Crash slow motion', 0.05, 1, 0.01]])
    .onFinishChange(({ property }: { property: string }) => { if (property === 'traffic') on.traffic(); });
  gui.add({ sky: 'lowsun' as Scenario }, 'sky', Object.fromEntries(Object.entries(SCENARIOS).map(([k, v]) => [v.label, k]))).name('Light').onChange(on.sky);
  gui.add({ q: quality() }, 'q', { High: 'high', Medium: 'medium', Low: 'low' }).name('Graphics (reloads)').onChange((q: Quality) => setQuality(q));
  gui.add(tuning, 'volume', 0, 1, 0.05).name('Volume');
  gui.add(tuning, 'fpsLimit', { 'As fast as the screen': 0, '60': 60, '30': 30 }).name('Frame rate limit');
  gui.add({ copy: async () => {
    const changed = Object.fromEntries(Object.entries(tuning).filter(([k, v]) => v !== defaults[k as keyof typeof defaults]));
    const text = JSON.stringify(changed);
    on.toast((await copyText(text)) ? 'Copied your changes' : text);
  } }, 'copy').name('Copy my changes');
  gui.add({ reset: () => { Object.assign(tuning, defaults); gui.controllersRecursive().forEach((c) => c.updateDisplay()); saveTuning(); on.traffic(); } }, 'reset').name('Reset to defaults');
  gui.onFinishChange(saveTuning);
  gui.hide();
  return { toggle: () => { if (gui._hidden) gui.show(); else gui.hide(); } };
}

import { KuroCatEngine } from './catEngine';
import { catAudio } from './audio';

const canvas = document.getElementById('pet-canvas') as HTMLCanvasElement;
const stage = document.getElementById('stage') as HTMLDivElement;
const rageFill = document.getElementById('rage-fill') as HTMLDivElement;
const ragePct = document.getElementById('rage-pct') as HTMLSpanElement;
const statusBadge = document.getElementById('status-badge') as HTMLSpanElement;
const btnAutoType = document.getElementById('btn-auto-type') as HTMLButtonElement;

catAudio.setEnabled(true);
const engine = new KuroCatEngine(canvas, { embedded: true });
engine.setRenderScale(1.0);
engine.setCatAppearance('dafeiyu');
engine.setKeyboardConfig('108', 'viewer');
engine.start();

(window as unknown as { __engine?: KuroCatEngine }).__engine = engine;

const CODE_TO_VK: Record<string, number> = {
  Enter: 0x0d,
  Backspace: 0x08,
  Space: 0x20,
  Escape: 0x1b,
  Tab: 0x09,
  ShiftLeft: 0xa0,
  ShiftRight: 0xa1,
  ControlLeft: 0xa2,
  AltLeft: 0xa4,
  ArrowUp: 0x26,
  ArrowDown: 0x28,
  ArrowLeft: 0x25,
  ArrowRight: 0x27,
};

function resolveVk(e: KeyboardEvent): number {
  let vk = CODE_TO_VK[e.code];
  if (!vk && e.code.startsWith('Key')) vk = e.code.charCodeAt(3);
  if (!vk && e.code.startsWith('Digit')) vk = e.code.charCodeAt(5);
  return vk || e.keyCode || 0x41;
}

window.addEventListener('keydown', (e) => {
  engine.onKeyDown(resolveVk(e), e.repeat);
});

window.addEventListener('keyup', (e) => {
  engine.onKeyUp(resolveVk(e));
});

stage.addEventListener('mousemove', (e) => {
  const r = canvas.getBoundingClientRect();
  const relX = (e.clientX - r.left) / Math.max(1, r.width);
  const relY = (e.clientY - r.top) / Math.max(1, r.height);
  const overHead = relX > 0.34 && relX < 0.66 && relY > 0.14 && relY < 0.58;
  engine.onWindowCursor(relX, relY, overHead, 'pointer');
  if (!overHead) {
    engine.onGlobalMouseMove(relX, relY);
  }
});

stage.addEventListener('mouseleave', () => {
  engine.onWindowCursor(0.5, 0.5, false, 'touch');
});

stage.addEventListener('mousedown', (e) => {
  engine.onMouseDown(e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left');
});

window.addEventListener('mouseup', (e) => {
  engine.onMouseUp(e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left');
});

let is108 = true;
let mashTimer: number | null = null;

function stopMash(): void {
  if (mashTimer !== null) {
    window.clearInterval(mashTimer);
    mashTimer = null;
    btnAutoType.textContent = '⌨️ 模拟狂敲键盘攒怒气';
  }
}

document.getElementById('btn-sleep')?.addEventListener('click', () => {
  stopMash();
  engine.triggerSleepDemo();
  statusBadge.textContent = '💤 呼呼大睡吐泡泡中…（点「唤醒并打哈欠」或敲键盘唤醒）';
});

document.getElementById('btn-wake-yawn')?.addEventListener('click', () => {
  stopMash();
  engine.triggerWakeDemo();
  statusBadge.textContent = '🥱 睡泡啵地破掉，醒来伸懒腰打哈欠！';
});

document.getElementById('btn-yawn')?.addEventListener('click', () => {
  stopMash();
  engine.triggerYawnDemo();
  statusBadge.textContent = '😮 困困打哈欠中…';
});

document.getElementById('btn-rage')?.addEventListener('click', () => {
  stopMash();
  engine.triggerCrossDemo();
  statusBadge.textContent = '💢 拍桌暴怒！！（点「摸头安抚消气」或在头顶来回抚摸可顺毛）';
});

document.getElementById('btn-pet')?.addEventListener('click', () => {
  stopMash();
  engine.triggerHappyDemo(3000);
  statusBadge.textContent = '💙 摸头顺毛成功，大肥鱼开心冒爱心～';
});

document.getElementById('btn-layout')?.addEventListener('click', () => {
  is108 = !is108;
  engine.setKeyboardConfig(is108 ? '108' : '65', 'viewer');
});

btnAutoType.addEventListener('click', () => {
  if (mashTimer !== null) {
    stopMash();
    return;
  }
  btnAutoType.textContent = '⏹ 停止模拟打字';
  statusBadge.textContent = '⌨️ 模拟连续高频打字中…观察右上角暴怒条满后自动拍桌！';
  const vks = [0x41, 0x53, 0x44, 0x46, 0x4a, 0x4b, 0x4c, 0x20, 0x0d, 0x45, 0x52, 0x54];
  mashTimer = window.setInterval(() => {
    const vk = vks[Math.floor(Math.random() * vks.length)];
    engine.onKeyDown(vk, false);
    window.setTimeout(() => engine.onKeyUp(vk), 45);
  }, 160);
});

window.setInterval(() => {
  const pct = Math.round(engine.getDaFeiYuRageMeter() * 100);
  rageFill.style.width = `${pct}%`;
  ragePct.textContent = `${pct}%`;
}, 80);

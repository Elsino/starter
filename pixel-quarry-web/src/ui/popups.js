// Little floating "+12" numbers where ore breaks, and "BOOM" where TNT goes off.
export class Popups {
  constructor(parent, n = 24) {
    this.els = [];
    this.i = 0;
    for (let k = 0; k < n; k++) {
      const el = document.createElement('span');
      el.className = 'pop';
      el.setAttribute('aria-hidden', 'true');
      parent.appendChild(el);
      this.els.push(el);
    }
  }

  spawn(sx, sy, text, kind) {
    const el = this.els[this.i];
    this.i = (this.i + 1) % this.els.length;
    el.textContent = text;
    el.className = 'pop ' + kind;
    el.style.left = sx + 'px';
    el.style.top = sy + 'px';
    for (const a of el.getAnimations()) a.cancel();
    el.animate([
      { transform: 'translate(-50%,-50%) scale(.5)', opacity: 0 },
      { transform: 'translate(-50%,-110%) scale(1.15)', opacity: 1, offset: 0.18 },
      { transform: 'translate(-50%,-260%) scale(1)', opacity: 0 },
    ], { duration: kind === 'boom' ? 900 : 1150, easing: 'cubic-bezier(.2,.7,.3,1)' });
  }
}

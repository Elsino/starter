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
    Popups.layer();
  }

  /** A fixed, full-window layer for flying coins. Body is a grid: anything appended to it directly would
   *  become a grid item, add a row and resize the stage (which blanks the canvas for a frame). */
  static layer() {
    let l = document.getElementById('flyLayer');
    if (!l) {
      l = document.createElement('div');
      l.id = 'flyLayer'; l.setAttribute('aria-hidden', 'true');
      l.style.cssText = 'position:fixed;inset:0;z-index:30;pointer-events:none;overflow:hidden;contain:strict';
      document.body.appendChild(l);
    }
    return l;
  }

  /** A small coin that flies from (sx, sy) to the coin counter, so rewards visibly land in your purse. */
  coin(sx, sy, target) {
    if (!target || (this.flying || 0) >= 8) return;
    const r = target.getBoundingClientRect(), el = document.createElement('i');
    el.className = 'coin flycoin'; el.setAttribute('aria-hidden', 'true');
    el.style.left = sx + 'px'; el.style.top = sy + 'px';
    Popups.layer().appendChild(el);
    this.flying = (this.flying || 0) + 1;
    const dx = r.left + 14 - sx, dy = r.top + r.height / 2 - sy;
    const a = el.animate([
      { transform: 'translate(-50%,-50%) scale(.6)', opacity: 0 },
      { transform: `translate(calc(-50% + ${dx * 0.15}px), calc(-50% + ${dy * 0.05 - 40}px)) scale(1.1)`, opacity: 1, offset: 0.25 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.7)`, opacity: 0.9 },
    ], { duration: 650 + Math.random() * 200, easing: 'cubic-bezier(.5,0,.75,0)' });
    a.onfinish = () => {
      el.remove(); this.flying--;
      target.animate([{ transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 160 });
    };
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

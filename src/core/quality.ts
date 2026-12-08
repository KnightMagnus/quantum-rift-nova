// Graphics quality, toggled with F4 and remembered between sessions.
// High: pixel glow, cloud decks on planets and in orbit. Low: the plain pixel renderer, for slow machines.

const KEY = 'qrnova.quality';

function load(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'low';
  } catch {
    return true;
  }
}

export const quality = {
  high: load(),
  toggle(): boolean {
    this.high = !this.high;
    try {
      localStorage.setItem(KEY, this.high ? 'high' : 'low');
    } catch {
      /* private mode */
    }
    return this.high;
  },
};

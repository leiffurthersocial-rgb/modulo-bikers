"""Renders the game's sounds. Run from the repository root: python tools/sound.py [preview.png]
SYNTHESISED STAND-IN for recorded CC0 loops: an inline four modelled as exhaust pulses through resonating pipes.
Everything periodic is filtered in the frequency domain, so every loop is exactly seamless.
Writes public/assets/sound.bin (16-bit mono, 32 kHz) and sound.json (where each sound starts)."""
import json, sys
import numpy as np

SR = 32000
RPMS = [1500, 2400, 3600, 5000, 6700, 8600, 10800, 13400]
rnd = np.random.default_rng(5)

def freqs(n): return np.fft.rfftfreq(n, 1 / SR)
def through(x, H): return np.fft.irfft(np.fft.rfft(x) * H, len(x))
def low(f, fc, order=2): return 1 / np.sqrt(1 + (f / fc) ** (2 * order))
def high(f, fc, order=1): return (f / fc) ** order / np.sqrt(1 + (f / fc) ** (2 * order))
def peak(f, fc, q, gain): return 1 + (gain - 1) / (1 + (q * (f / np.maximum(fc, 1) - fc / np.maximum(f, 1))) ** 2)
def pipe(f, length, reflect, loss, speed=520):
    """A pipe open at the far end: resonates at odd quarter waves, less so at high frequency."""
    return 1 / (1 + reflect * np.exp(-f / loss) * np.exp(-2j * np.pi * f * 2 * length / speed))
def level(x, rms): return x * rms / np.sqrt(np.mean(x ** 2))

def engine(rpm, load):
    """About 1.2 s holding a whole number of engine cycles; `load` 1 = full throttle, 0 = coasting."""
    cycle = 120 / rpm; cycles = round(1.2 / cycle); n = round(cycles * cycle * SR); t = np.arange(n) / SR; T = n / SR / cycles
    order = [0, 1, 3, 2] # firing order; each cylinder is a little different, which gives the growl below the scream
    strength = 1 + np.array([.10, -.07, .045, -.075]); offset = np.array([0, .006, -.004, .005]); header = np.array([.47, .52, .50, .455])
    f = freqs(n); out = np.zeros(n)
    rise = .00013 if load else .0003; hold = min(.0032, .30 * T / 4 + .0004) * (1 if load else 1.4)
    for c in range(4):
        pulse, gate = np.zeros(n), np.zeros(n)
        for k in range(cycles):
            at = (k + (order.index(c)) / 4 + offset[c]) * T + rnd.normal(0, .0007 if load else .003) * T / 4
            a = strength[c] * (1 + rnd.normal(0, .02 if load else .10)); x = (t - at) % (n / SR)
            shape = (1 - np.exp(-x / rise)) * np.exp(-x / hold); pulse += a * shape; gate += a * np.exp(-x / (hold * 1.6)) * (x < T / 3)
        noise = rnd.normal(0, 1, n) * gate * (.04 if load else .045)
        out += through(pulse - pulse.mean() + through(noise, high(f, 500) * low(f, 6500, 1)), pipe(f, header[c], .55, 2600))
    # Collector, tail pipe, silencer; opening the throttle opens the valve in the exhaust.
    H = pipe(f, .92, .42, 1500) * pipe(f, .33, .30, 3800) * high(f, 90, 1) * (f / 700 + .25)
    H = H * low(f, (2200 + rpm * .5) if load else (900 + rpm * .16), 1) * low(f, 9000, 2)
    x = level(through(out, H), 1); x = np.tanh(x * (1.25 if load else .8)); x = level(x, 1)
    fire = rpm / 30
    if load: # intake roar from the airbox, right under the rider's chin
        i = through(through(out, low(f, 1500, 2)), peak(f, 240, 1.6, 4) * peak(f, 610, 2.2, 3.0) * high(f, 120)); x += level(i, .55 * min(1, rpm / 6000))
    # Straight-cut gears and valve gear: thin, high and quiet.
    whine = sum(a * np.sin(2 * np.pi * round(rpm / 60 * k * n / SR) / (n / SR) * t + p) for k, a, p in ((18.0, .5, 0), (36.0, .3, 1), (23.0, .35, 2)))
    x += level(through(whine, low(f, 7000, 2)) + 1e-9 * t, .045 + .05 * rpm / 14000); x += level(through(rnd.normal(0, 1, n), high(f, 2500, 2) * low(f, 8000, 2)), .02)
    x = through(x, high(f, 55, 2) * peak(f, 2800, 1.1, 1.35) * low(f, 10500, 3))
    loud = (.10 + .13 * (rpm / 13400) ** .8) * (1 if load else .52)
    return level(x, loud)

def pop(kind):
    """Unburnt fuel going off in the exhaust when the throttle shuts."""
    n = int(SR * .28); t = np.arange(n) / SR; f = freqs(n); x = np.zeros(n)
    for _ in range(1 + kind % 3):
        at = rnd.uniform(0, .07) * (kind > 0); y = t - at; x += (y > 0) * rnd.uniform(.6, 1) * (rnd.normal(0, 1, n) * np.exp(-np.maximum(y, 0) / .006) + 2.2 * np.exp(-np.maximum(y, 0) / .0018))
    x = through(x, pipe(f, .92, .6, 1800) * pipe(f, .5, .45, 2500) * high(f, 110) * low(f, 4200, 1)); return x / np.abs(x).max() * np.minimum(1, (n - np.arange(n)) / 1500) * .8

def shaped(seconds, H, fade=0):
    n = int(SR * seconds); return through(rnd.normal(0, 1, n), H(freqs(n)))

def crash(kind):
    n = int(SR * (1.9 if kind == 0 else .9)); t = np.arange(n) / SR; f = freqs(n)
    env = lambda at, d: (t >= at) * np.exp(-np.maximum(t - at, 0) / d)
    x = 1.4 * level(shaped(n / SR, lambda f: low(f, 190, 2) * high(f, 30)), 1) * env(0, .11) + .8 * level(shaped(n / SR, lambda f: high(f, 500) * low(f, 5000)), 1) * env(0, .05)
    for _ in range(26 if kind == 0 else 9): # panels, glass and brackets, each ringing at its own notes
        at = abs(rnd.normal(0, .32)); base = rnd.uniform(420, 3600); d = rnd.uniform(.015, .09); a = rnd.uniform(.08, .4) * np.exp(-at / .8)
        for m in (1, 1.51, 2.37, 3.11): x += a / m * np.sin(2 * np.pi * base * m * t + rnd.uniform(0, 6)) * env(at, d / m)
        x += a * 1.2 * level(shaped(n / SR, lambda f, b=base: peak(f, b, 3, 9) * high(f, 300)), 1) * env(at, d * .5)
    return np.tanh(x * .75) * np.minimum(1, (n - np.arange(n)) / 4000) * .85

def horn():
    """Two disc horns a third apart, slightly out of tune with themselves."""
    n = SR; t = np.arange(n) / SR; f = freqs(n); x = sum(np.tanh(3 * np.sin(2 * np.pi * h * t + p)) for h, p in ((415, 0), (417, 1), (522, 2), (523, .4)))
    return level(through(x, peak(f, 1900, 1.4, 3) * high(f, 350) * low(f, 5200, 2)), .16)

def scrape():
    n = SR * 2; f = freqs(n); x = shaped(2, lambda f: peak(f, 1250, 5, 6) * peak(f, 2900, 7, 7) * peak(f, 4700, 6, 5) * high(f, 500) * low(f, 7500))
    rough = np.abs(shaped(2, lambda f: low(f, 38, 2))); return np.tanh(level(x * (.35 + rough / rough.mean()), .2) * 1.2)

if __name__ == '__main__':
    sounds = {f'on{r}': engine(r, 1) for r in RPMS} | {f'off{r}': engine(r, 0) for r in RPMS} | {f'pop{k}': pop(k) for k in range(5)} | {f'crash{k}': crash(k) for k in range(2)} | {'scrape': scrape(), 'horn': horn()}
    # Wind over a helmet: deep rumble plus hiss. Two unrelated copies make it wide.
    for side in 'LR': sounds[f'wind{side}'] = level(shaped(3.7, lambda f: 1 / np.maximum(f, 25) ** .75 * low(f, 5000, 1) * peak(f, 380, .7, 1.7)), .2)
    sounds['roll'] = level(shaped(2.3, lambda f: peak(f, 900, 1.1, 5) * high(f, 160) * low(f, 2600, 1)), .2) # tyres of a passing car
    sounds['diesel'] = level(engine(1500, 1) + .6 * level(shaped(len(engine(1500, 1)) / SR, lambda f: low(f, 400, 1)), .1), .2)
    at, where, data = 0, {}, []
    for k, x in sounds.items():
        q = (np.clip(x, -1, 1) * 32767).astype('<i2'); where[k] = [at, len(q)]; at += len(q); data.append(q)
        print(f'{k:9s} {len(q) / SR:5.2f} s  peak {np.abs(x).max():.2f}  rms {np.sqrt(np.mean(x ** 2)):.3f}')
    np.concatenate(data).tofile('public/assets/sound.bin'); json.dump({'rate': SR, 'rpms': RPMS, 'sounds': where}, open('public/assets/sound.json', 'w'))
    if len(sys.argv) > 1:
        from PIL import Image
        for m in ('on', 'off'):
            for r in RPMS: # tone against noise in each band, in decibels
                x = sounds[f'{m}{r}']; P = np.abs(np.fft.rfft(x)) ** 2; f = freqs(len(x)); c = round(r / 120 * len(x) / SR); i = np.arange(len(P)); tone = np.minimum(i % c, c - i % c) <= 1
                print(m, r, ' '.join(f'{10 * np.log10(P[tone & (f >= a) & (f < b)].sum() / P[~tone & (f >= a) & (f < b)].sum()):5.0f} ({10 * np.log10(P[(f >= a) & (f < b)].sum() / P.sum()):4.0f})' for a, b in ((0, 500), (500, 1500), (1500, 4000), (4000, 9000))))
        cols = []
        for k in [f'{m}{r}' for m in ('on', 'off') for r in RPMS] + ['pop1', 'crash0', 'scrape', 'windL', 'roll']:
            x = sounds[k]; w = 1024; fr = [np.abs(np.fft.rfft(x[i:i + w] * np.hanning(w))) for i in range(0, len(x) - w, 700)]; s = 20 * np.log10(np.array(fr).T[::-1][::2] + 1e-4); cols += [np.clip((s + 45) / 85, 0, 1), np.ones((s.shape[0], 3))]
        im = (np.concatenate(cols, 1) * 255).astype('u1'); Image.fromarray(im).resize((im.shape[1], im.shape[0] * 2)).save(sys.argv[1])

// Time is in seconds from the page clock. No recording, transcripts or audio buffers.
const ease = (start, end, t) => {
    const x = Math.max(0, Math.min(1, (t - start) / (end - start)));
    return x * x * (3 - 2 * x);
};

const rest = {
    stage: 0,
    size: 1,
    lift: 0,
    lean: 0,
    spine: 0.03,
    sway: 0,
    nod: -0.02,
    yaw: -0.06,
    bank: 0.02,
    dx: 0.07,
    dy: 0.03,
    brow: 0.006,
    arch: 0.063,
    aperture: 0.94,
    tilt: 0,
    smile: 0.7,
    x: -2.28,
    y: -5.64,
    z: 1,
    pitch: 0.128,
    roll: 0,
    turn: 2.866,
    ex: -2.61,
    ey: -3.39,
    ez: 0.14,
    curl: 0.56,
    point: 0,
    watch: 0,
};
const listen = {
    size: 1.074,
    lift: -0.065,
    lean: 0.085,
    spine: 0,
    sway: 0.064,
    nod: 0.047,
    yaw: 0.023,
    bank: 0.134,
    dx: -0.08,
    dy: 0.25,
    brow: 0.057,
    arch: 0.132,
    aperture: 0.98,
    smile: 0.49,
};
const check = {
    lean: 0.041,
    spine: -0.184,
    sway: 0.037,
    nod: 0.36,
    yaw: -0.37,
    bank: -0.04,
    dx: -0.65,
    dy: -0.643,
    brow: -0.049,
    arch: 0.042,
    aperture: 0.801,
    tilt: 0.09,
    smile: 0.24,
    x: -1.73,
    y: -1.2,
    z: 2.31,
    pitch: -0.24,
    roll: 0.354,
    turn: 0.178,
    ex: -2.83,
    ey: -3.06,
    ez: 1.02,
    curl: 0.886,
    watch: 1,
};
const offer = {
    stage: 0.39,
    size: 0.92,
    lean: 0.021,
    spine: -0.29,
    nod: 0.017,
    yaw: -0.324,
    dx: -0.683,
    dy: -0.178,
    brow: 0.04,
    smile: 0.68,
    x: -4.06,
    y: -1.463,
    z: 1.66,
    pitch: 0.195,
    roll: -1.393,
    turn: 1.538,
    ex: -3.13,
    ey: -3.09,
    ez: 0.662,
    curl: 0.063,
};
const acknowledge = {
    x: -1.13,
    y: -2.368,
    z: 2.246,
    pitch: 0.116,
    roll: 0.03,
    turn: -0.87,
    ex: -2.607,
    ey: -3.268,
    ez: 0.81,
    curl: 0.147,
    lift: -0.046,
    lean: 0.102,
    nod: 0.1,
    dy: 0.26,
};

function mix(a, b, weight) {
    const out = {};
    for (const key in rest) out[key] = a[key] + ((b[key] ?? rest[key]) - a[key]) * weight;
    return out;
}

export function acting() {
    let phase = 'idle',
        from = rest,
        last = rest,
        began = -10;
    let handoff = '',
        presented = -10,
        boundary = -10,
        interrupted = -10;
    return {
        set(next, now) {
            if (next === phase) return;
            if (phase === 'speaking' && next === 'listening') interrupted = now;
            if (next !== 'idle') handoff = '';
            phase = next;
            from = last;
            began = now;
            boundary = -10;
        },
        present(layout, now) {
            if (phase !== 'idle') return;
            handoff = layout === 'focus' ? '' : layout;
            presented = now;
            from = last;
            began = now;
        },
        word(now) {
            if (phase === 'speaking') boundary = now;
        },
        pose(now, reduced) {
            if (reduced) {
                handoff = '';
                from = last = rest;
                return { ...rest, time: 0, lag: 0, blink: 0, jaw: 0, wide: 0, round: 0 };
            }
            const elapsed = now - began;
            const age = now - presented;
            const speaking = phase === 'speaking';
            const yieldTime = now - interrupted;
            const pulse = Math.exp(-Math.max(0, now - boundary) * 7.5);
            const offerTime = handoff && phase === 'idle' ? 1 - ease(0.91, 1.66, age) : 0;
            let target = { ...rest };
            let delay = 0,
                duration = 0.394;
            if (phase === 'listening') {
                Object.assign(target, listen);
                target.arch += 0.071 * (1 - ease(0.26, 0.86, elapsed));
                if (yieldTime < 1.03) {
                    target = mix(target, { ...target, ...acknowledge }, 1 - ease(0.58, 1.03, yieldTime));
                    target.brow += 0.13 * (1 - ease(0.2, 0.48, yieldTime));
                }
            } else if (phase === 'thinking') {
                // Fast local replies should never start a full watch gesture.
                Object.assign(target, check);
                delay = 0.24;
                duration = 0.69;
                target.nod += 0.027 * Math.sin(2.1 * elapsed);
            } else if (speaking) {
                // A small raised finger followed by a hand to the chest if interrupted.
                const gesture = ease(0.42, 1.08, elapsed) * (1 - ease(4.32, 5.08, elapsed));
                target = mix(
                    rest,
                    {
                        x: -2.45,
                        y: -1.17,
                        z: 2.08,
                        pitch: 0.1,
                        roll: -0.48,
                        turn: 0.3,
                        ex: -2.91,
                        ey: -3.24,
                        ez: 0.72,
                        curl: 0.96,
                        point: 1,
                    },
                    gesture,
                );
                Object.assign(target, {
                    spine: -0.04,
                    yaw: 0.011,
                    smile: 0.41,
                    brow: 0.025 + 0.049 * pulse,
                    bank: -0.043,
                    nod: -0.04 + 0.045 * pulse + 0.028 * Math.sin(elapsed * 3.2),
                });
            } else if (offerTime) {
                duration = 0.57;
                const split = handoff === 'split';
                const gesture = split
                    ? offer
                    : {
                          ...acknowledge,
                          nod: handoff === 'board' ? -0.148 : 0.163,
                          dy: handoff === 'board' ? 0.52 : -0.51,
                      };
                target = mix(rest, gesture, offerTime);
                // Return eye contact while keeping the palm open for a beat.
                const back = ease(0.74, 1.13, age);
                for (const k of ['yaw', 'spine', 'dx', 'dy']) target[k] += (rest[k] - target[k]) * back;
            }
            const hold = phase === 'listening' && yieldTime < 0.6 ? 0.14 : delay;
            const body = ease(hold, hold + duration, elapsed);
            const eyes = ease(0, 0.143, elapsed);
            last = mix(from, target, body);
            for (const k of ['dx', 'dy', 'arch', 'brow']) last[k] = from[k] + (target[k] - from[k]) * eyes;
            // Raise the arm alongside the body, turning the wrist once it clears the coat.
            if (from.y < -4) last.x -= 0.63 * Math.sin(Math.PI * body) * ease(-4, -2, target.y);
            const breath = Math.sin(now * 1.73);
            const blinkTime = (now + 1.54) % 4.36;
            const syllable = 0.5 + 0.5 * Math.sin(28 * elapsed + 1.3 * Math.sin(elapsed * 11));
            const articulation = speaking ? ease(0, 0.046, elapsed) * (0.52 + 0.48 * pulse) : 0;
            return {
                ...last,
                time: now,
                lift: last.lift + 0.022 * breath,
                bank: last.bank + 0.011 * breath,
                lag: Math.sin(Math.PI * body),
                blink: ease(0, 0.065, blinkTime) * (1 - ease(0.093, 0.195, blinkTime)),
                jaw: articulation * (0.135 + 0.81 * syllable),
                wide: articulation * syllable,
                round: articulation * (0.5 + 0.5 * Math.sin(12 * elapsed)),
            };
        },
    };
}

import {
    createInstance, createReveal, destroyInstance, PRESETS,
    setInstanceColors, setInstancePaused, updateInstanceSize,
} from 'img-fx';

export function createImageEffect(canvas, overlay) {
    const size = { cssWidth: 560, cssHeight: 315 };
    const reveal = createReveal({ canvas: overlay, shaderCanvas: canvas, ...size });
    const instance = createInstance({ canvas, ...size, preset: PRESETS['pixels-organic'].modes.dark, cardBg: '#081832' });
    instance.reveal = reveal;
    setInstanceColors(instance, ['#05122d', '#184289', '#279aff', '#91eaff', '#4951c2', '#302766', '#89bfff']);
    return {
        pause: () => setInstancePaused(instance, true),
        dispose: () => destroyInstance(instance),
        reveal(image, complete) {
            const scale = 560 / Math.max(image.width, image.height);
            const cssWidth = Math.max(1, Math.round(image.width * scale));
            const cssHeight = Math.max(1, Math.round(image.height * scale));
            updateInstanceSize(instance, cssWidth, cssHeight);
            setInstancePaused(instance, false);
            reveal.startReveal({ image, cssWidth, cssHeight, onRevealComplete: () => queueMicrotask(complete) });
        },
    };
}

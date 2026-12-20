import { Scene, OrthographicCamera, WebGLRenderer } from 'three';
import { butler } from './model.js';
import { acting } from './acting.mjs';

// The existing presence scheduler owns the single animation loop and visibility.
export function createButler(aura) {
    const canvas = document.createElement('canvas');
    canvas.className = 'butler';
    canvas.setAttribute('aria-hidden', 'true');
    const context = canvas.getContext('webgl2', {
        alpha: true,
        antialias: true,
        powerPreference: 'low-power',
    });
    if (!context) return;
    const renderer = new WebGLRenderer({ canvas, context, alpha: true });
    const camera = new OrthographicCamera(-5.4, 5.4, 4.5, -4.5, 0.1, 80);
    camera.position.z = 20;
    const scene = new Scene();
    const animate = butler(scene);
    const controls = acting();
    let failed = false;
    function fallback() {
        failed = true;
        aura.classList.remove('in-person');
        canvas.remove();
        renderer.dispose();
    }
    canvas.addEventListener('webglcontextlost', fallback, { once: true });
    renderer.debug.onShaderError = () => {
        failed = true;
    };
    aura.append(canvas);

    return {
        ...controls,
        draw(now, still, side, ratio) {
            if (failed) return;
            try {
                const h = Math.min(780, Math.round(side * ratio));
                const w = Math.round(h * 1.2);
                if (canvas.height !== h || canvas.width !== w) renderer.setSize(w, h, false);
                const hand = animate(controls.pose(now, still));
                renderer.render(scene, camera);
                if (failed || context.isContextLost()) return fallback();
                aura.classList.add('in-person');
                return hand;
            } catch {
                fallback();
            }
        },
    };
}

// Share the existing Three.js bundle. Use Image FX's imperative API so the
// local dashboard needs neither a React root nor a remote image URL.
export { createImageEffect } from './image-effect.mjs';

import * as T from 'three';
const pi = Math.PI,
    s = Math.sin,
    c = Math.cos,
    V = (...a) => new T.Vector3(...a);
export function group(p, x = 0, y = 0, z = 0) {
    const a = new T.Group();
    p.add(a);
    a.position.set(x, y, z);
    return a;
}
// Values are display-referred, ranging from midnight velvet to the watch highlights.
const materials = {};
function ink(k) {
    if (!materials[k])
        materials[k] = new T.ShaderMaterial({
            uniforms: { tone: { value: k } },
            side: T.DoubleSide,
            vertexShader: `varying vec3 N,P; varying vec2 U;
   void main(){N=normalMatrix*normal;P=position;U=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
            fragmentShader: `varying vec3 N,P; varying vec2 U; uniform float tone;
   void main(){
    vec3 n=normalize(N); if(n.z<0.) n=-n;
    float rim=pow(1.-n.z,2.1);
    float diffuse=max(0.,dot(n,normalize(vec3(-.49,.61,.695))));
    float key=pow(max(0.,dot(n,normalize(vec3(-.36,.41,.83)))),18.);
    float edge=max(0.,dot(n,normalize(vec3(.94,.21,-.08))));
    vec3 ink=vec3(.044,.145,.32)*.65+diffuse*vec3(.305,.508,.72)+key*vec3(.14,.16,.17);
    vec3 col=ink*tone+vec3(.028,.046,.093);
    col+=pow(edge,3.)*vec3(.065,.4,.87)*min(1.,tone*2.);
    col+=rim*vec3(.16,.56,1.)*min(1.,tone*2.);
    vec2 g=U*vec2(189.,108.);
    g.x+=.5*mod(floor(g.y),2.);
    float size=clamp(.24+rim*.18,.18,.42);
    float dots=1.-smoothstep(size-.13,size+.085,length(fract(g)-.5));
    float aa=1.-smoothstep(.38,1.35,length(fwidth(U*vec2(189.,108.))));
    col+=aa*(dots-.35)*vec3(.17,.335,.47)*min(1.,tone*1.35);
    if(tone<0.) col=tone< -2.?vec3(.86,.99,1.):tone< -1.5?vec3(.09,.63,1.):vec3(.007,.015,.05);
    gl_FragColor=vec4(col,1.);
   }`,
        });
    return materials[k];
}
function mesh(p, geometry, k) {
    let o = new T.Mesh(geometry, ink(k));
    p.add(o);
    return o;
}
const sphere = new T.SphereGeometry(1, 48, 32);
function oval(p, k, x, y, z, w, h, d) {
    const o = mesh(p, sphere, k);
    o.scale.set(w, h, d);
    o.position.set(x, y, z);
    return o;
}
function sheet(p, k, cols, rows, fn) {
    const g = new T.PlaneGeometry(1, 1, cols, rows),
        o = mesh(p, g, k);
    o.updateShape = (f) => {
        let a = g.attributes.position;
        for (let j = 0; j <= rows; j++)
            for (let i = 0; i <= cols; i++) a.setXYZ(j * (cols + 1) + i, ...f(i / cols, j / rows));
        a.needsUpdate = true;
        g.computeVertexNormals();
        g.computeBoundingSphere();
    };
    o.updateShape(fn);
    return o;
}
function sweep(p, k, pts, radius, depth = 1) {
    const path = new T.CatmullRomCurve3(pts.map((a) => V(...a)));
    const geo = new T.TubeGeometry(path, Math.max(14, pts.length * 5), 1, 10, false);
    const a = geo.attributes.position;
    for (let i = 0; i < a.count; i++) {
        const t = geo.attributes.uv.getX(i),
            m = path.getPointAt(t),
            r = typeof radius === 'function' ? radius(t) : radius;
        a.setXYZ(
            i,
            m.x + r * (a.getX(i) - m.x),
            m.y + r * (a.getY(i) - m.y),
            m.z + depth * r * (a.getZ(i) - m.z),
        );
    }
    geo.computeVertexNormals();
    return mesh(p, geo, k);
}
function lathe(p, k, rings) {
    let path = new T.CatmullRomCurve3(rings.map((a) => V(...a)));
    return sheet(p, k, 96, 60, (u, v) => {
        const { x: r, y, z: d } = path.getPoint(v),
            a = 2 * pi * (u - 0.5);
        return [s(a) * r, y, c(a) * d];
    });
}
const taper = (t) => Math.pow(Math.max(0.0001, s(pi * t)), 0.6);
function face(root) {
    const head = group(root),
        eyes = [],
        whiskers = [];
    // Contoured jaw, eye sockets, cheekbones and chin in one surface.
    const shape = new T.CatmullRomCurve3(
        [
            [0, -1.62, 0],
            [0.55, -1.54, 0.8],
            [0.9, -1.25, 1.03],
            [1.12, -0.64, 1.12],
            [1.32, -0.05, 1.14],
            [1.28, 0.6, 1.19],
            [1.21, 1.29, 1.07],
            [0.89, 1.78, 0.78],
            [0, 2, 0],
        ].map((a) => V(...a)),
    );
    const skin = sheet(head, 0.84, 144, 104, (u, v) => {
        const { x: r, y, z: d } = shape.getPoint(v),
            a = 2 * pi * (u - 0.5),
            x = r * s(a),
            l = Math.abs(x);
        const fall = (a, b) => Math.exp(-a * a - b * b);
        return [
            x,
            y,
            d * c(a) +
                Math.max(0, c(a)) *
                    (0.39 * fall(l / 0.18, (y + 0.096) / 0.493) +
                        0.266 * fall(l / 0.263, (y + 0.241) / 0.174) +
                        0.12 * fall(l / 0.46, (y + 1.32) / 0.23) +
                        0.1 * fall(l / 0.65, (y + 0.68) / 0.32) +
                        0.15 * fall((l - 0.77) / 0.34, (y + 0.17) / 0.34) -
                        0.18 * fall((l - 0.53) / 0.36, (y - 0.35) / 0.21) +
                        0.085 * fall((l - 0.5) / 0.43, (y - 0.68) / 0.16)),
        ];
    });
    const base = skin.geometry.attributes.position.array.slice();

    oval(head, 1, -0.002, -0.23, 1.514, 0.24, 0.209, 0.266);
    const mouth = group(head, 0, -0.87, 1.179);
    let open = sheet(mouth, -1, 42, 10, () => [0, 0, 0]),
        lip = sheet(mouth, 0.63, 42, 5, () => [0, 0, 0]),
        teeth = sheet(mouth, 1.9, 42, 5, () => [0, 0, 0]);
    for (const f of [-1, 1]) {
        oval(head, 0.86, f * 0.18, -0.286, 1.36, 0.15, 0.116, 0.156);
        oval(head, 0.05, f * 0.137, -0.352, 1.502, 0.07, 0.037, 0.033);
        let ear = group(head, f * 1.29, -0.09, 0.005);
        ear.rotation.z = -f * 0.31;
        oval(ear, 0.81, 0, 0, 0, 0.233, 0.46, 0.184);
        oval(ear, 0.35, 0.022 * f, 0.03, 0.127, 0.144, 0.29, 0.079);
        oval(ear, 0.91, -0.071 * f, -0.044, 0.18, 0.081, 0.18, 0.052);
        // Eye whites and iris live under separate upper and lower lid contours.
        const orbit = group(head, f * 0.53, 0.306, 0.972);
        orbit.rotation.y = f * 0.365;
        orbit.rotation.z = -f * 0.055;
        const eye = group(orbit);
        const ball = oval(eye, 1.63, 0, 0, 0, 0.369, 0.208, 0.207);
        ball.material = ball.material.clone();
        const iris = new T.Vector2();
        ball.material.uniforms.iris = { value: iris };
        ball.material.fragmentShader =
            'uniform vec2 iris;\n' +
            ball.material.fragmentShader.replace(
                'gl_FragColor=vec4(col,1.);',
                `
    vec2 d=(P.xy-iris)*vec2(1.86,1.);
    float r=length(d);
    col=mix(col,vec3(.024,.077,.177),1.-smoothstep(.76,.815,r));
    vec3 cyan=vec3(.05,.46,.91)*(.67-.57*d.y+.13*sin(atan(d.y,d.x)*22.));
    col=mix(col,cyan,1.-smoothstep(.642,.71,r));
    col=mix(col,vec3(.005,.021,.063),1.-smoothstep(.465,.508,r));
    col+=vec3(.86,.95,1.)*(1.-smoothstep(.132,.195,length(d-vec2(-.191,.238))));
    col+=vec3(.45,.69,1.)*(1.-smoothstep(.057,.092,length(d-vec2(.262,-.28))));
    col*=1.-.46*smoothstep(.22,.96,P.y);
    gl_FragColor=vec4(col,1.);`,
            );
        const lid = group(orbit);
        sweep(
            lid,
            0.14,
            [
                [-0.38, 0, 0],
                [-0.22, 0.146, 0.11],
                [0, 0.18, 0.112],
                [0.23, 0.142, 0.092],
                [0.38, 0.008, 0],
            ],
            (t) => 0.035 * taper(t),
        );
        sweep(
            orbit,
            0.62,
            [
                [-0.36, -0.043, 0.017],
                [-0.21, -0.169, 0.065],
                [0.02, -0.205, 0.09],
                [0.245, -0.146, 0.075],
                [0.365, -0.028, 0.012],
            ],
            (t) => 0.052 * taper(t),
        );
        const brow = group(orbit, 0, 0.378, 0.06);
        sweep(
            brow,
            1.55,
            [
                [-f * 0.406, -0.038, 0.052],
                [-f * 0.238, 0.028, 0.106],
                [f * 0.043, 0.115, 0.138],
                [f * 0.23, 0.111, 0.111],
                [f * 0.5, -0.031, -0.04],
            ],
            (t) => 0.112 * taper(t) ** 0.6 * (1.36 - 0.93 * t),
        );
        eyes.push({ eye, iris, brow, f, lid });
        for (let j = 0; j < 4; j++) {
            sweep(
                head,
                0.91 + 0.11 * j,
                [
                    [f * 1.169, 0.74 + 0.04 * j, 0.446],
                    [f * 1.298, 0.611 + 0.103 * j, 0.254],
                    [f * 1.353, 0.451 + 0.13 * j, 0.024],
                    [f * 1.322, 0.399 + 0.116 * j, -0.478],
                    [f * 1.208, 0.196 + 0.13 * j, -0.634],
                ],
                (t) => 0.106 * taper(t),
            );
        }
        const w = group(head, f * 0.027, -0.477, 1.355);
        for (let j = 0; j < 5; j++) {
            let l = j * 0.031;
            sweep(
                w,
                1.12 + 0.094 * j,
                [
                    [0, -0.065 + l, 0.002],
                    [f * 0.176, -0.079 + l, 0.033],
                    [f * 0.466, -0.21 + l, -0.027],
                    [f * 0.744, -0.246 + l * 0.6, -0.161],
                    [f * 0.942, -0.12 + l * 0.3, -0.233],
                    [f * 0.93, 0.04, -0.24],
                    [f * 0.857, 0.078, -0.23],
                ],
                (t) => (0.101 - j * 0.006) * Math.pow(1 - t, 0.74) * Math.min(1, 0.5 + t * 10),
            );
        }
        whiskers.push([w, f]);
        for (let j = 0; j < 6; j++) {
            let yy = j * 0.071;
            sweep(
                head,
                1.07 + j * 0.095,
                [
                    [f * 0.74, 1.25 + yy, 0.76],
                    [f * 1.18, 1.17 + yy * 0.63, 0.463],
                    [f * 1.287, 0.878 + yy * 0.66, 0.005],
                    [f * 1.245, 0.672 + yy * 0.52, -0.41],
                    [f * 1.08, 0.567 + yy * 0.6, -0.82],
                ],
                (t) => 0.15 * taper(t),
            );
        }
        sweep(
            head,
            0.92,
            [
                [f * 1.172, 1.08, 0.508],
                [f * 1.286, 0.594, 0.385],
                [f * 1.255, -0.188, 0.31],
            ],
            (t) => 0.115 * (1 - t * t),
        );
    }
    oval(head, 0.59, 0, 0.939, -0.298, 1.367, 1.075, 1.202);
    const fringe = group(head);
    for (let j = 0; j < 14; j++) {
        const t = j / 13;
        sweep(
            fringe,
            1.04 + 0.46 * (1 - t) + 0.115 * c(j * 4),
            [
                [1.105 - 0.28 * t, 1.24 + 0.32 * t, 0.65 - 0.51 * t],
                [0.767 - 0.19 * t, 1.56 + 0.54 * t, 1.002 - 0.61 * t],
                [0.231 - 0.21 * t, 1.68 + 0.635 * t, 1.096 - 0.56 * t],
                [-0.54 - 0.1 * t, 1.454 + 0.617 * t, 1.035 - 0.6 * t],
                [-1.106 - 0.036 * t, 1.18 + 0.53 * t, 0.743 - 0.6 * t],
                [-1.347, 0.895 + 0.558 * t, 0.369 - 0.424 * t],
                [-1.46, 0.86 + 0.331 * t, 0.155 - 0.367 * t],
                [-1.461, 0.98 + 0.287 * t, 0.12 - 0.33 * t],
            ],
            (u) => 0.142 * taper(u) ** 0.61,
        );
    }
    for (let j = 0; j < 3; j++) {
        sweep(
            head,
            0.4 + j * 0.065,
            [
                [-0.55, 1.04 + 0.094 * j, 1.021],
                [-0.04, 1.006 + 0.103 * j, 1.161 - 0.025 * j],
                [0.54, 1.064 + 0.105 * j, 1.02],
            ],
            (t) => 0.012 * taper(t),
        );
    }
    return {
        head,
        act(m) {
            fringe.rotation.z = 0.013 * Math.sin(m.time * 4.2) * m.lag;
            fringe.rotation.x = 0.021 * m.lag;
            for (const { eye, iris, brow, f, lid } of eyes) {
                eye.scale.y = Math.max(0.035, m.aperture * (1 - m.blink) * 0.97);
                lid.scale.y = eye.scale.y;
                iris.set(m.dx * 0.365 - f * 0.128, m.dy * 0.239 - 0.023);
                eye.visible = m.blink < 0.867;
                brow.position.y = 0.36 + m.brow + (f === 1 ? m.arch : 0);
                brow.rotation.z = f * (-0.112 + m.tilt + (f === 1 ? m.arch * 0.52 : 0));
            }
            for (const [w, f] of whiskers)
                w.rotation.z = f * (m.smile * 0.118 + m.jaw * 0.057 + 0.027 * m.lag);
            const a = skin.geometry.attributes.position;
            for (let i = 0; i < a.count; i++)
                a.setY(
                    i,
                    base[3 * i + 1] - Math.min(1, Math.max(0, (-base[3 * i + 1] - 0.65) * 2)) * m.jaw * 0.208,
                );
            a.needsUpdate = true;
            const width = 0.386 + 0.096 * m.smile + 0.087 * m.wide - 0.165 * m.round;
            function lips(u, v, kind) {
                const q = 2 * u - 1,
                    bulge = Math.max(0, 1 - q * q),
                    h = (0.029 + m.jaw * 0.282) * bulge ** 0.63;
                const top = 0.019 * m.jaw + m.smile * 0.128 * q * q + 0.025 * q * m.smile;
                const y =
                    kind === 1
                        ? top - h - 0.013 - v * 0.053 * bulge
                        : kind === 2
                          ? top - v * Math.min(h * 0.32, 0.065)
                          : top - v * h;
                return [width * q, y, 0.076 - 0.117 * q * q - 0.028 * m.jaw * v + (kind === 2 ? 0.016 : 0)];
            }
            open.updateShape((u, v) => lips(u, v, 0));
            lip.updateShape((u, v) => lips(u, v, 1));
            teeth.visible = m.jaw > 0.24 && m.round < 0.68;
            if (teeth.visible) teeth.updateShape((u, v) => lips(u, v, 2));
        },
    };
}

function suit(root) {
    lathe(root, 0.59, [
        [0.695, -1.47, 0.637],
        [0.642, -0.25, 0.618],
        [0.81, 0.458, 0.69],
    ]);
    lathe(root, 0.275, [
        [2.6, -4.76, 1.53],
        [2.43, -2.61, 1.4],
        [2.36, -1.45, 1.196],
        [2.11, -0.94, 0.974],
        [1.04, -0.539, 0.817],
        [0.65, -0.337, 0.658],
    ]);
    lathe(root, 1.38, [
        [0.743, -0.91, 0.944],
        [0.747, -0.381, 0.742],
        [0.757, -0.11, 0.708],
    ]);
    function panel(k, points) {
        let g = new T.BufferGeometry(),
            verts = [],
            idx = [];
        for (const a of points) verts.push(...a);
        for (let i = 1; i < points.length - 1; i++) idx.push(0, i, i + 1);
        g.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
        g.setIndex(idx);
        g.computeVertexNormals();
        mesh(root, g, k);
    }
    for (const f of [-1, 1]) {
        const side = (pts) => pts.map(([x, y, z]) => [x * f, y, z]);
        panel(
            1.37,
            side([
                [0, -0.598, 1.114],
                [0.715, -0.638, 1.026],
                [0.7, -1.66, 1.32],
                [0.175, -3.48, 1.561],
                [0, -3.66, 1.6],
            ]),
        );
        panel(
            1.72,
            side([
                [0.055, -0.754, 1.346],
                [0.698, -0.258, 0.87],
                [0.832, -0.717, 1.254],
                [0.568, -1.22, 1.496],
            ]),
        );
        const edge = side([
            [0.79, -0.366, 0.761],
            [1.783, -1.027, 1.052],
            [1.243, -1.155, 1.258],
            [1.758, -1.472, 1.307],
            [0.087, -3.81, 1.63],
        ]);
        panel(0.488, [...edge, ...side([[0.743, -1.45, 1.416]])]);
        sweep(root, 0.98, edge.slice(2), 0.016);
        sweep(root, 0.82, [edge[0], edge[1], edge[2]], 0.012);
        sweep(
            root,
            0.79,
            side([
                [0.795, -0.46, 0.838],
                [0.747, -1.45, 1.452],
                [0.087, -3.81, 1.624],
            ]),
            0.013,
        );
        const tie = group(root, 0, -0.964, 1.55);
        sheet(tie, 0.54, 40, 32, (u, v) => [
            f * (0.104 + 0.622 * v),
            (0.142 + 0.187 * v) * c(2 * pi * u) + 0.059 * v,
            (0.133 + 0.078 * v) * s(2 * pi * u) + 0.064 * v,
        ]);
        sweep(
            tie,
            1.09,
            side([
                [0.169, 0.046, 0.16],
                [0.435, 0.101, 0.207],
                [0.646, 0.179, 0.221],
            ]),
            (t) => 0.016 * taper(t),
        );
    }
    oval(root, 0.91, 0, -0.964, 1.77, 0.198, 0.192, 0.142);
    for (let j = 0; j < 3; j++)
        oval(root, 0.26, 0, -1.607 - 0.52 * j, 1.381 + 0.066 * j, 0.072, 0.077, 0.055);
    oval(root, 0.255, 2.079, -2.74, 0, 0.67, 1.719, 0.791).rotation.z = 0.15;
}
function hand(root) {
    const wrist = group(root);
    oval(wrist, 1.31, 0, 0.046, 0, 0.232, 0.162, 0.157);
    oval(wrist, 1.32, 0, 0.344, 0, 0.347, 0.426, 0.205);
    const fingers = [];
    for (let i = 0; i < 4; i++) {
        const h = [0.49, 0.62, 0.68, 0.59][i],
            knuckle = group(wrist, (i - 1.5) * 0.156, 0.583 - Math.abs(2 - i) * 0.024, 0);
        let joints = [],
            part = knuckle;
        for (let j = 0; j < 3; j++) {
            const l = h * [0.44, 0.32, 0.24][j],
                r = 0.094 - j * 0.01;
            oval(part, 1.4, 0, l * 0.5, 0, r, l * 0.5 + 0.057, r * 1.043);
            joints.push(part);
            part = group(part, 0, l, 0);
        }
        fingers.push(joints);
    }
    const thumb = group(wrist, 0.212, 0.233, 0.06);
    oval(thumb, 1.39, 0, 0.135, 0, 0.124, 0.234, 0.116);
    const tip = group(thumb, 0, 0.303, 0);
    oval(tip, 1.43, 0, 0.115, 0, 0.102, 0.198, 0.1);
    const clock = group(wrist, 0, 0.814, 0.424);
    for (const [k, r, z] of [
        [1.66, 0.491, 0],
        [0.399, 0.455, 0.049],
        [0.09, 0.422, 0.073],
    ]) {
        const disc = mesh(clock, new T.CylinderGeometry(r, r, 0.103, 80), k);
        disc.rotation.x = pi / 2;
        disc.position.z = z;
    }
    for (let i = 0; i < 12; i++) {
        const g = group(clock);
        g.rotation.z = (pi * i) / 6;
        oval(g, -3, 0, 0.345, 0.134, 0.014, 0.035, 0.01);
    }
    for (const [a, r] of [
        [0, 0.31],
        [1.042, 0.231],
    ]) {
        const g = group(clock);
        g.rotation.z = a;
        oval(g, -3, 0, r * 0.5, 0.144, 0.021, r * 0.54, 0.015);
    }
    oval(clock, 1.55, 0, 0.528, 0, 0.069, 0.085, 0.076);
    const ring = mesh(clock, new T.TorusGeometry(0.098, 0.021, 12, 30), 1.69);
    ring.position.y = 0.653;
    const chain = sheet(root, 1.46, 8, 66, () => [0, 0, 0]);
    return (m) => {
        wrist.position.set(m.x, m.y, m.z);
        wrist.rotation.set(m.pitch, -m.roll, m.turn, 'ZYX');
        const g = m.watch;
        clock.position.z = 0.591 + 0.172 * (1 - g);
        clock.scale.setScalar(Math.max(g, 0.00001));
        clock.visible = g > 0.003;
        chain.visible = g > 0.06;
        if (chain.visible) {
            wrist.updateMatrixWorld(true);
            const p = V(0, 0.745, 0).applyMatrix4(clock.matrix).applyMatrix4(wrist.matrix);
            chain.updateShape((u, t) => [
                p.x * (1 - t) - 1.2 * t + 0.019 * g * c(u * pi * 2) - 0.82 * s(pi * t) * g,
                p.y * (1 - t) - 2.9 * t - 1.08 * s(t * pi) * g,
                p.z * (1 - t) + 1.55 * t + 0.019 * g * s(u * pi * 2) + 0.174 * s(pi * t),
            ]);
        }
        fingers.forEach((finger, i) => {
            const curl = m.curl * (i === 3 ? 1 - m.point : 1);
            finger.forEach((j, k) => {
                j.rotation.x = 0.07 + curl * [0.97, 1.19, 0.9][k] + (3 - i) * 0.029;
                j.rotation.z = k === 0 ? (1.5 - i) * (0.158 - 0.12 * curl) : 0;
            });
        });
        thumb.rotation.set(0.297 + 0.97 * m.curl, 0.3, -1.001 + 0.98 * m.curl);
        tip.rotation.x = 0.316 + 1.23 * m.curl;
    };
}
export function butler(scene) {
    const base = group(scene),
        body = group(base),
        neck = group(body, 0, 0.112, 0);
    suit(body);
    const faceRig = face(neck),
        pose = hand(base);
    const sparks = stardust([faceRig.head, body, base]);
    const shoulder = group(base),
        forearm = group(base);
    function sleeve(g, r1, r2, cuff) {
        lathe(g, 0.284, [
            [r1, 0, r1],
            [r1 * 1.07, 0.15, r1 * 1.03],
            [r2 * 1.06, 0.827, r2 * 1.1],
            [r2, 0.938, r2],
        ]);
        if (cuff)
            lathe(g, 1.38, [
                [r2 * 0.87, 0.908, r2 * 0.87],
                [r2 * 0.93, 1, r2 * 0.93],
            ]);
    }
    sleeve(shoulder, 0.57, 0.45, false);
    sleeve(forearm, 0.46, 0.297, true);
    const shoulderCap = oval(base, 0.276, 0, 0, 0, 0.61, 0.546, 0.577),
        elbowCap = oval(base, 0.26, 0, 0, 0, 0.488, 0.478, 0.459);
    function bone(g, a, b) {
        const v = b.clone().sub(a);
        g.position.copy(a);
        g.scale.y = v.length();
        g.quaternion.setFromUnitVectors(V(0, 1, 0), v.normalize());
    }
    return (m) => {
        sparks(m.time);
        base.position.set(m.stage, -0.525 + m.lift, 0);
        base.scale.setScalar(m.size);
        body.rotation.set(m.lean, m.spine, m.sway, 'YXZ');
        neck.rotation.set(m.nod, m.yaw, m.bank, 'YXZ');
        faceRig.head.position.set(0, 1.595, 0.081);
        faceRig.act(m);
        body.updateMatrix();
        const a = V(-2.01, -1.381, 0).applyMatrix4(body.matrix);
        const b = V(m.ex, m.ey, m.ez),
            w = V(m.x, m.y, m.z);
        shoulderCap.position.copy(a);
        elbowCap.position.copy(b);
        bone(shoulder, a, b);
        bone(forearm, b, w);
        pose(m);
        return V(-0.82, 0.15, 0).add(w).multiplyScalar(m.size).add(base.position);
    };
}

// Attached dust drifts on the contours. Stable seeds keep the same points across cuts.
function stardust([head, body, base]) {
    let seed = 301;
    const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const time = { value: 0 };
    for (const [parent, count, kind] of [
        [head, 5400, 0],
        [body, 6300, 1],
        [base, 1800, 2],
    ]) {
        const pos = [],
            data = [];
        for (let i = 0; i < count; i++) {
            const a = pi * 2 * rand(),
                f = rand(),
                z = rand(),
                scatter = rand() ** 3;
            if (kind === 0) {
                const phi = (f - 0.29) * 2.12,
                    l = 1.332 + scatter * 0.209;
                const x = l * c(phi) * s(a),
                    y = 0.245 + 1.901 * s(phi),
                    d = 1.21 * c(phi) * c(a);
                if (d > 0.094 && Math.abs(x) < 1.224 && y < 1.6) continue;
                pos.push(x, y, d);
            } else if (kind === 1) {
                const y = -0.648 - f * 3.397;
                const x = (1.288 + 1.179 * Math.min(1, f * 4.8) ** 0.631 + scatter * 0.334) * s(a);
                pos.push(x, y, (1.017 + f * 0.654 + 0.1 * scatter) * c(a));
            } else {
                const x = (rand() - 0.5) * 8.71;
                pos.push(x, -3.47 + z * 2.35 - 0.28 * Math.abs(x), rand() * 1.7);
            }
            data.push(rand() * 2 * pi, rand(), scatter);
        }
        const geo = new T.BufferGeometry();
        geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
        geo.setAttribute('info', new T.Float32BufferAttribute(data, 3));
        const mat = new T.ShaderMaterial({
            transparent: true,
            blending: T.AdditiveBlending,
            depthWrite: false,
            uniforms: { time },
            vertexShader: `attribute vec3 info;uniform float time;varying float light;
   void main(){
    float t=time*(.75+info.y)+info.x;
    vec3 p=position+vec3(.113*sin(t),.163*cos(t),.063*sin(t*1.72))*info.z;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
    gl_PointSize=1.2+info.y*info.y*3.7;
    light=(.56+.42*sin(t*1.23))*(.33+.67*info.y);
   }`,
            fragmentShader: `varying float light;
   void main(){float r=distance(gl_PointCoord,vec2(.5));gl_FragColor=vec4(vec3(.175,.61,1.),light*(1.-smoothstep(.0,.49,r)));}`,
        });
        parent.add(new T.Points(geo, mat));
    }
    return (t) => {
        time.value = t;
    };
}

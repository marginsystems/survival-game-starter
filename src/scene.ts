import * as THREE from 'three';
import { disposeThreeResources } from './lifecycle.js';
import { RenderTier, clampPixelRatio, resolveCameraFov, resolveRenderTier } from './mobile-tier.js';
import { SimEvent, SimState } from './sim.js';
import { ProceduralTextures, createProceduralTextures } from './textures.js';
import { ResourceNode, WorldProp } from './world-gen.js';

export { resolveCameraFov };

const BASE_CAMERA_FOV = 45;

function freezeStaticObject(obj: THREE.Object3D): void {
  obj.updateMatrix();
  obj.matrixAutoUpdate = false;
}

function freezeStaticSubtree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    freezeStaticObject(obj);
  });
}

interface SkyKeyframe {
  t: number;
  zenith: THREE.Color;
  horizon: THREE.Color;
  fog: THREE.Color;
  sun: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  stars: number;
}

const SKY_KEYFRAMES: SkyKeyframe[] = [
  {
    t: 0.0,
    zenith: new THREE.Color('#2c6bb5'),
    horizon: new THREE.Color('#f7c985'),
    fog: new THREE.Color('#8cb2a8'),
    sun: new THREE.Color('#fff0c2'),
    sunIntensity: 1.95,
    hemiSky: new THREE.Color('#9cd0ff'),
    hemiGround: new THREE.Color('#475c3c'),
    hemiIntensity: 0.95,
    stars: 0.0,
  },
  {
    t: 0.22,
    zenith: new THREE.Color('#25599e'),
    horizon: new THREE.Color('#f5ba74'),
    fog: new THREE.Color('#82a095'),
    sun: new THREE.Color('#ffdfa3'),
    sunIntensity: 2.05,
    hemiSky: new THREE.Color('#ffdba8'),
    hemiGround: new THREE.Color('#43543a'),
    hemiIntensity: 0.92,
    stars: 0.0,
  },
  {
    t: 0.44,
    zenith: new THREE.Color('#241f52'),
    horizon: new THREE.Color('#ea6a3a'),
    fog: new THREE.Color('#5a3e4d'),
    sun: new THREE.Color('#ff813b'),
    sunIntensity: 1.35,
    hemiSky: new THREE.Color('#d87860'),
    hemiGround: new THREE.Color('#2b2535'),
    hemiIntensity: 0.62,
    stars: 0.35,
  },
  {
    t: 0.58,
    zenith: new THREE.Color('#090e26'),
    horizon: new THREE.Color('#19254c'),
    fog: new THREE.Color('#111933'),
    sun: new THREE.Color('#8ab6f8'),
    sunIntensity: 0.68,
    hemiSky: new THREE.Color('#3c5694'),
    hemiGround: new THREE.Color('#141c2c'),
    hemiIntensity: 0.42,
    stars: 0.98,
  },
  {
    t: 0.80,
    zenith: new THREE.Color('#0a102a'),
    horizon: new THREE.Color('#1c2a54'),
    fog: new THREE.Color('#131c38'),
    sun: new THREE.Color('#90bdf8'),
    sunIntensity: 0.65,
    hemiSky: new THREE.Color('#3d5896'),
    hemiGround: new THREE.Color('#151d2e'),
    hemiIntensity: 0.42,
    stars: 0.95,
  },
  {
    t: 0.91,
    zenith: new THREE.Color('#2b467d'),
    horizon: new THREE.Color('#f29c72'),
    fog: new THREE.Color('#867382'),
    sun: new THREE.Color('#ffd39b'),
    sunIntensity: 1.45,
    hemiSky: new THREE.Color('#f0b294'),
    hemiGround: new THREE.Color('#3b3e42'),
    hemiIntensity: 0.72,
    stars: 0.15,
  },
];

interface NodeVisual {
  node: ResourceNode;
  root: THREE.Group;
  body: THREE.Group;
  baseScale: number;
  crystalMeshes: THREE.Mesh[];
}

interface WispVisual {
  root: THREE.Group;
  orbitGroup: THREE.Group;
}

interface BurstParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  gravity: number;
}

interface EmberSpark {
  sprite: THREE.Sprite;
  angle: number;
  radius: number;
  height: number;
  speed: number;
  drift: number;
}

export class EmberScene {
  private readonly container: HTMLElement;
  private readonly renderTier: RenderTier;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly textures: ProceduralTextures;

  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly fireLight: THREE.PointLight;
  private readonly fireFillLight: THREE.PointLight;
  private readonly fog: THREE.FogExp2;

  private readonly skyUniforms: {
    uZenithColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uSunStrength: { value: number };
  };
  private readonly starPoints: THREE.Points;
  private readonly starMaterial: THREE.PointsMaterial;

  private readonly worldGroup = new THREE.Group();
  private readonly nodeVisuals = new Map<number, NodeVisual>();
  private readonly wispVisuals = new Map<number, WispVisual>();

  // Campfire pieces
  private readonly fireFlames: THREE.Mesh[] = [];
  private readonly coalMesh: THREE.Mesh;
  private readonly safeRingMesh: THREE.Mesh;
  private readonly fireGlowDecal: THREE.Mesh;
  private readonly hearthTier2Group = new THREE.Group();
  private readonly hearthTier3Group = new THREE.Group();
  private readonly embers: EmberSpark[] = [];

  // Ranger pieces
  private readonly playerRoot = new THREE.Group();
  private readonly playerBody = new THREE.Group();
  private readonly leftLeg = new THREE.Group();
  private readonly rightLeg = new THREE.Group();
  private readonly leftArm = new THREE.Group();
  private readonly rightArm = new THREE.Group();
  private readonly torchGroup = new THREE.Group();
  private readonly torchFlame: THREE.Mesh;
  private readonly torchLight: THREE.PointLight;
  private readonly playerCloakMat: THREE.MeshStandardMaterial;

  // Dynamic FX
  private readonly pulseRingMesh: THREE.Mesh;
  private readonly pulseRingMat: THREE.MeshBasicMaterial;
  private pulseRingAge = 1;
  private pulseRingMaxRadius = 5;
  private readonly particles: BurstParticle[] = [];
  private readonly particleGeo = new THREE.OctahedronGeometry(0.11, 0);
  private readonly burstMats = new Map<string, THREE.MeshBasicMaterial>();

  private readonly tempColorA = new THREE.Color();
  private readonly desiredTarget = new THREE.Vector3(0, 0.8, 0);
  private readonly cameraTarget = new THREE.Vector3(0, 0.8, 0);
  private readonly desiredCameraPos = new THREE.Vector3(0, 12.5, 13.5);
  private clockSec = 0;
  private shakeIntensity = 0;
  private currentSeed = -1;
  private disposed = false;

  constructor(container: HTMLElement, renderTier: RenderTier = resolveRenderTier()) {
    this.container = container;
    this.renderTier = renderTier;
    this.textures = createProceduralTextures();

    this.renderer = new THREE.WebGLRenderer({
      antialias: this.renderTier.antialias,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(
      clampPixelRatio(window.devicePixelRatio, this.renderTier.maxPixelRatio)
    );
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = this.renderTier.shadowMapType;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    freezeStaticObject(this.scene);
    this.fog = new THREE.FogExp2('#82a095', 0.0175);
    this.scene.fog = this.fog;

    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(
      resolveCameraFov(BASE_CAMERA_FOV, aspect),
      aspect,
      0.2,
      160
    );
    this.camera.position.set(0, 11.8, 13.8);
    this.camera.lookAt(0, 0.8, 0.4);

    // Sky dome shader
    this.skyUniforms = {
      uZenithColor: { value: new THREE.Color('#25599e') },
      uHorizonColor: { value: new THREE.Color('#f5ba74') },
      uSunDir: { value: new THREE.Vector3(0.45, 0.45, -0.75).normalize() },
      uSunColor: { value: new THREE.Color('#ffdfa3') },
      uSunStrength: { value: 1.0 },
    };
    const skyGeo = new THREE.SphereGeometry(88, 28, 18);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uZenithColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunStrength;
        varying vec3 vWorldDir;
        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y * 1.35 + 0.08, 0.0, 1.0);
          vec3 col = mix(uHorizonColor, uZenithColor, pow(h, 0.65));
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float halo = pow(sunDot, 10.0) * 0.42 * uSunStrength;
          float disc = smoothstep(0.9965, 0.9985, sunDot) * 1.1 * uSunStrength;
          col += uSunColor * (halo + disc);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skyMesh = new THREE.Mesh(skyGeo, skyMat);
    freezeStaticObject(skyMesh);
    this.scene.add(skyMesh);

    // Twinkling starfield dome
    const starCount = 240;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i += 1) {
      const theta = ((i * 137.508) % 360) * (Math.PI / 180);
      const phi = Math.acos(0.18 + ((i * 29.7) % 100) / 122);
      const r = 74;
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    this.starMaterial = new THREE.PointsMaterial({
      color: '#e8f1ff',
      map: this.textures.glowSprite,
      size: 1.5,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.starPoints = new THREE.Points(starGeo, this.starMaterial);
    freezeStaticObject(this.starPoints);
    this.scene.add(this.starPoints);

    // Lighting
    this.hemiLight = new THREE.HemisphereLight('#ffdba8', '#43543a', 0.92);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#ffdfa3', 2.0);
    this.sunLight.position.set(16, 22, -14);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(
      this.renderTier.shadowMapSize,
      this.renderTier.shadowMapSize
    );
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 70;
    const d = 22;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);

    this.fireLight = new THREE.PointLight('#ff9636', 28, 20, 1.5);
    this.fireLight.position.set(0, 1.45, 0);
    this.scene.add(this.fireLight);

    this.fireFillLight = new THREE.PointLight('#ff6422', 8, 9, 1.8);
    this.fireFillLight.position.set(0, 0.55, 0);
    this.scene.add(this.fireFillLight);

    // Terrain & mountains
    this.buildTerrain();
    this.buildMountainBackdrop();

    // Campfire hearth
    const hearthBuilt = this.buildCampfire();
    this.coalMesh = hearthBuilt.coalMesh;
    this.safeRingMesh = hearthBuilt.safeRingMesh;
    this.fireGlowDecal = hearthBuilt.fireGlowDecal;

    // Ranger character
    const rangerBuilt = this.buildRanger();
    this.torchFlame = rangerBuilt.torchFlame;
    this.torchLight = rangerBuilt.torchLight;
    this.playerCloakMat = rangerBuilt.cloakMat;
    this.scene.add(this.playerRoot);

    // Pulse ring
    const ringGeo = new THREE.RingGeometry(0.75, 1.0, 40);
    ringGeo.rotateX(-Math.PI / 2);
    this.pulseRingMat = new THREE.MeshBasicMaterial({
      color: '#ffbe4a',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.pulseRingMesh = new THREE.Mesh(ringGeo, this.pulseRingMat);
    this.pulseRingMesh.position.y = 0.14;
    this.pulseRingMesh.visible = false;
    this.scene.add(this.pulseRingMesh);

    freezeStaticObject(this.worldGroup);
    this.scene.add(this.worldGroup);
  }

  private buildTerrain(): void {
    const geo = new THREE.PlaneGeometry(60, 60, 48, 48);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const dist = Math.hypot(x, z);
      if (dist > 17.8) {
        const edge = Math.min(1, (dist - 17.8) / 11.5);
        const ridge =
          Math.sin(x * 0.24) * Math.cos(z * 0.21) * 1.1 +
          Math.sin((x + z) * 0.14) * 0.8 +
          1.4;
        // Keep southern camera sightline gently sloped so camera never clips ground
        const southFlatten = z > 10 && Math.abs(x) < 11 ? 0.22 : 1.0;
        pos.setY(i, edge * edge * Math.max(0.1, ridge) * 2.1 * southFlatten);
      }
    }
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      map: this.textures.groundMap,
      bumpMap: this.textures.groundBump,
      bumpScale: 0.16,
      roughness: 0.94,
      metalness: 0.02,
    });
    const ground = new THREE.Mesh(geo, mat);
    ground.receiveShadow = true;
    freezeStaticObject(ground);
    this.scene.add(ground);
  }

  private buildMountainBackdrop(): void {
    const group = new THREE.Group();
    const peakMat = new THREE.MeshStandardMaterial({
      color: '#344757',
      roughness: 0.95,
      flatShading: true,
    });
    const capMat = new THREE.MeshStandardMaterial({
      color: '#cfdbe6',
      roughness: 0.85,
      flatShading: true,
    });

    const peakAngles = [-2.85, -2.42, -2.02, -1.62, -1.25, -0.84, -0.42, -0.05, 0.34, 2.75];
    for (let i = 0; i < peakAngles.length; i += 1) {
      const ang = peakAngles[i];
      const dist = 37 + (i % 3) * 5.5;
      const height = 12 + (i % 4) * 4.2;
      const radius = 8.5 + (i % 3) * 2.4;

      const peak = new THREE.Group();
      peak.position.set(Math.cos(ang) * dist, -0.6, Math.sin(ang) * dist);
      peak.rotation.y = i * 1.1;

      const base = new THREE.Mesh(new THREE.ConeGeometry(radius, height, 6), peakMat);
      base.position.y = height * 0.5;
      peak.add(base);

      const cap = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.36, height * 0.36, 6), capMat);
      cap.position.y = height * 0.82;
      peak.add(cap);

      group.add(peak);
    }

    freezeStaticSubtree(group);
    this.scene.add(group);
  }

  private buildCampfire(): {
    coalMesh: THREE.Mesh;
    safeRingMesh: THREE.Mesh;
    fireGlowDecal: THREE.Mesh;
  } {
    const hearthGroup = new THREE.Group();

    const stoneMat = new THREE.MeshStandardMaterial({
      map: this.textures.stoneMap,
      color: '#888b91',
      roughness: 0.9,
      flatShading: true,
    });

    // Ring of 12 sculpted stones
    const stoneCount = 12;
    for (let i = 0; i < stoneCount; i += 1) {
      const ang = (i / stoneCount) * Math.PI * 2;
      const r = 1.18 + (i % 2) * 0.08;
      const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32 + (i % 3) * 0.05, 0), stoneMat);
      stone.position.set(Math.cos(ang) * r, 0.19, Math.sin(ang) * r);
      stone.scale.set(1.15, 0.72, 0.95);
      stone.rotation.set(i * 0.4, ang, i * 0.3);
      stone.castShadow = true;
      stone.receiveShadow = true;
      freezeStaticObject(stone);
      hearthGroup.add(stone);
    }

    // Glowing ember coal bed
    const coalMat = new THREE.MeshStandardMaterial({
      color: '#3a1a10',
      emissive: '#ff4810',
      emissiveIntensity: 1.6,
      roughness: 0.9,
      flatShading: true,
    });
    const coalMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.96, 0.16, 10), coalMat);
    coalMesh.position.y = 0.08;
    freezeStaticObject(coalMesh);
    hearthGroup.add(coalMesh);

    // Crossed charred firewood logs
    const logMat = new THREE.MeshStandardMaterial({
      map: this.textures.barkMap,
      color: '#523424',
      roughness: 0.92,
    });
    for (let i = 0; i < 4; i += 1) {
      const ang = (i / 4) * Math.PI + 0.35;
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.55, 7), logMat);
      log.position.set(Math.cos(ang) * 0.12, 0.25 + (i % 2) * 0.06, Math.sin(ang) * 0.12);
      log.rotation.z = Math.PI / 2 - 0.18;
      log.rotation.y = ang;
      log.castShadow = true;
      freezeStaticObject(log);
      hearthGroup.add(log);
    }

    // Multi-layer animated 3D flames
    const flameConfigs = [
      { r: 0.56, h: 1.55, color: '#ff5216', x: 0, z: 0, opacity: 0.88 },
      { r: 0.4, h: 1.25, color: '#ff9d22', x: 0.04, z: -0.03, opacity: 0.92 },
      { r: 0.22, h: 0.85, color: '#fff0a8', x: -0.02, z: 0.02, opacity: 0.98 },
      { r: 0.26, h: 0.92, color: '#ff701e', x: 0.24, z: 0.16, opacity: 0.84 },
      { r: 0.24, h: 0.88, color: '#ff8a1f', x: -0.22, z: -0.14, opacity: 0.84 },
    ];
    for (const cfg of flameConfigs) {
      const geo = new THREE.ConeGeometry(cfg.r, cfg.h, 6);
      geo.translate(0, cfg.h * 0.5, 0);
      const mat = new THREE.MeshBasicMaterial({
        color: cfg.color,
        transparent: true,
        opacity: cfg.opacity,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cfg.x, 0.2, cfg.z);
      this.fireFlames.push(mesh);
      hearthGroup.add(mesh);
    }

    // Hearth Tier 2 upgrade visuals: 4 carved glowing rune stones
    const runeStoneMat = new THREE.MeshStandardMaterial({
      color: '#4f5562',
      roughness: 0.85,
      flatShading: true,
    });
    const runeGlowMat = new THREE.MeshBasicMaterial({ color: '#ffbe4f' });
    for (let i = 0; i < 4; i += 1) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const pillar = new THREE.Group();
      pillar.position.set(Math.cos(ang) * 1.72, 0, Math.sin(ang) * 1.72);
      pillar.rotation.y = -ang;
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.86, 0.26), runeStoneMat);
      body.position.y = 0.42;
      body.castShadow = true;
      pillar.add(body);
      const rune = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), runeGlowMat);
      rune.position.y = 0.98;
      pillar.add(rune);
      this.hearthTier2Group.add(pillar);
    }
    this.hearthTier2Group.visible = false;
    freezeStaticSubtree(this.hearthTier2Group);
    hearthGroup.add(this.hearthTier2Group);

    // Hearth Tier 3 upgrade visuals: radiant outer ember arches
    const tier3Ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.72, 0.055, 6, 24),
      new THREE.MeshBasicMaterial({ color: '#ffad33', transparent: true, opacity: 0.72 })
    );
    tier3Ring.rotation.x = Math.PI / 2;
    tier3Ring.position.y = 0.98;
    this.hearthTier3Group.add(tier3Ring);
    this.hearthTier3Group.visible = false;
    freezeStaticSubtree(this.hearthTier3Group);
    hearthGroup.add(this.hearthTier3Group);

    // Warm ground glow decal right under the campfire
    const decalGeo = new THREE.PlaneGeometry(5.6, 5.6);
    decalGeo.rotateX(-Math.PI / 2);
    const decalMat = new THREE.MeshBasicMaterial({
      map: this.textures.glowSprite,
      color: '#ff9632',
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const fireGlowDecal = new THREE.Mesh(decalGeo, decalMat);
    fireGlowDecal.position.y = 0.03;
    hearthGroup.add(fireGlowDecal);

    // Subtle ground safe-zone ring showing exact warmth / wisp-repel radius
    const safeRingGeo = new THREE.RingGeometry(0.96, 1.0, 56);
    safeRingGeo.rotateX(-Math.PI / 2);
    const safeRingMat = new THREE.MeshBasicMaterial({
      color: '#ffba52',
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const safeRingMesh = new THREE.Mesh(safeRingGeo, safeRingMat);
    safeRingMesh.position.y = 0.04;
    hearthGroup.add(safeRingMesh);

    // Rising ember sparks pool
    for (let i = 0; i < 36; i += 1) {
      const spriteMat = new THREE.SpriteMaterial({
        map: this.textures.glowSprite,
        color: i % 3 === 0 ? '#ffe694' : '#ff8a2a',
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(spriteMat);
      const size = 0.14 + (i % 4) * 0.045;
      sprite.scale.set(size, size, 1);
      hearthGroup.add(sprite);
      this.embers.push({
        sprite,
        angle: (i / 36) * Math.PI * 2,
        radius: 0.15 + (i % 5) * 0.12,
        height: (i / 36) * 4.2,
        speed: 0.9 + (i % 7) * 0.22,
        drift: 0.6 + (i % 4) * 0.3,
      });
    }

    freezeStaticObject(hearthGroup);
    this.scene.add(hearthGroup);
    return { coalMesh, safeRingMesh, fireGlowDecal };
  }

  private buildRanger(): {
    torchFlame: THREE.Mesh;
    torchLight: THREE.PointLight;
    cloakMat: THREE.MeshStandardMaterial;
  } {
    // Ground contact shadow
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.55, 18),
      new THREE.MeshBasicMaterial({ color: '#0a0f12', transparent: true, opacity: 0.34, depthWrite: false })
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.025;
    this.playerRoot.add(shadowDisc);

    this.playerRoot.add(this.playerBody);

    const cloakMat = new THREE.MeshStandardMaterial({
      color: '#2e6b54',
      roughness: 0.82,
      flatShading: true,
    });
    const pantsMat = new THREE.MeshStandardMaterial({ color: '#393f4b', roughness: 0.9 });
    const bootMat = new THREE.MeshStandardMaterial({ color: '#4d3221', roughness: 0.88 });
    const scarfMat = new THREE.MeshStandardMaterial({ color: '#e59a32', roughness: 0.78, flatShading: true });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#f2c59f', roughness: 0.78 });
    const hatMat = new THREE.MeshStandardMaterial({ color: '#5c3c26', roughness: 0.85, flatShading: true });
    const packMat = new THREE.MeshStandardMaterial({ color: '#7a5233', roughness: 0.88, flatShading: true });

    // Legs
    const makeLeg = (xOff: number, target: THREE.Group) => {
      target.position.set(xOff, 0.56, 0);
      const legMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.09, 0.44, 7), pantsMat);
      legMesh.position.y = -0.22;
      legMesh.castShadow = true;
      target.add(legMesh);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, 0.28), bootMat);
      boot.position.set(0, -0.48, 0.04);
      boot.castShadow = true;
      target.add(boot);
      this.playerBody.add(target);
    };
    makeLeg(-0.14, this.leftLeg);
    makeLeg(0.14, this.rightLeg);

    // Torso / ranger cloak
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 0.68, 8), cloakMat);
    torso.position.y = 0.88;
    torso.castShadow = true;
    this.playerBody.add(torso);

    // Warm ochre scarf
    const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.075, 6, 12), scarfMat);
    scarf.rotation.x = Math.PI / 2;
    scarf.position.y = 1.22;
    scarf.castShadow = true;
    this.playerBody.add(scarf);

    // Adventurer backpack + amber bedroll
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.48, 0.24), packMat);
    pack.position.set(0, 0.94, -0.26);
    pack.castShadow = true;
    this.playerBody.add(pack);

    const bedroll = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.46, 8), scarfMat);
    bedroll.rotation.z = Math.PI / 2;
    bedroll.position.set(0, 1.21, -0.28);
    bedroll.castShadow = true;
    this.playerBody.add(bedroll);

    // Head + eyes
    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.24, 1), skinMat);
    head.position.y = 1.44;
    head.castShadow = true;
    this.playerBody.add(head);

    const eyeMat = new THREE.MeshBasicMaterial({ color: '#1b1d24' });
    const leftEye = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 6), eyeMat);
    leftEye.position.set(-0.085, 1.46, 0.21);
    const rightEye = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 6), eyeMat);
    rightEye.position.set(0.085, 1.46, 0.21);
    this.playerBody.add(leftEye, rightEye);

    // Wide-brim ranger hat
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.46, 0.055, 10), hatMat);
    brim.position.y = 1.62;
    brim.castShadow = true;
    const crown = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.32, 8), hatMat);
    crown.position.y = 1.79;
    crown.castShadow = true;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.25, 0.06, 8), scarfMat);
    band.position.y = 1.67;
    this.playerBody.add(brim, crown, band);

    // Arms
    this.leftArm.position.set(-0.32, 1.14, 0);
    const leftArmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.07, 0.46, 7), cloakMat);
    leftArmMesh.position.y = -0.2;
    leftArmMesh.castShadow = true;
    this.leftArm.add(leftArmMesh);

    // Hip lantern hanging from left side
    const lanternMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.11, 0),
      new THREE.MeshStandardMaterial({
        color: '#ffd06e',
        emissive: '#ff9d2b',
        emissiveIntensity: 1.5,
      })
    );
    lanternMesh.position.set(-0.05, -0.44, 0.08);
    this.leftArm.add(lanternMesh);
    this.playerBody.add(this.leftArm);

    this.rightArm.position.set(0.32, 1.14, 0);
    const rightArmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.07, 0.46, 7), cloakMat);
    rightArmMesh.position.y = -0.2;
    rightArmMesh.castShadow = true;
    this.rightArm.add(rightArmMesh);

    // Crafted handheld Torch on right hand (hidden until crafted!)
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.62, 6), hatMat);
    handle.position.set(0.02, -0.24, 0.24);
    handle.rotation.x = 0.55;
    this.torchGroup.add(handle);

    const torchFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.13, 0.34, 6),
      new THREE.MeshBasicMaterial({ color: '#ffae2b' })
    );
    torchFlame.position.set(0.02, 0.07, 0.42);
    this.torchGroup.add(torchFlame);

    const torchLight = new THREE.PointLight('#ffaa38', 0, 11, 1.6);
    torchLight.position.set(0.02, 0.25, 0.46);
    this.torchGroup.add(torchLight);

    this.torchGroup.visible = false;
    this.rightArm.add(this.torchGroup);
    this.playerBody.add(this.rightArm);

    return { torchFlame, torchLight, cloakMat };
  }

  private buildPineVisual(scale: number, tint: number, harvestable: boolean): {
    root: THREE.Group;
    body: THREE.Group;
  } {
    const root = new THREE.Group();
    const body = new THREE.Group();

    const trunkMat = new THREE.MeshStandardMaterial({
      map: this.textures.barkMap,
      color: '#634330',
      roughness: 0.94,
    });

    // Stump remains visible when felled
    if (harvestable) {
      const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.34, 7), trunkMat);
      stump.position.y = 0.17;
      stump.castShadow = true;
      stump.receiveShadow = true;
      freezeStaticObject(stump);
      root.add(stump);
    }

    const trunkH = 1.25;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.26, trunkH, 7), trunkMat);
    trunk.position.y = trunkH * 0.5;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    body.add(trunk);

    const leafColor = new THREE.Color().setHSL(
      0.34 + (tint - 0.5) * 0.05,
      harvestable ? 0.44 : 0.32,
      harvestable ? 0.27 + tint * 0.08 : 0.18 + tint * 0.06
    );
    const leafMat = new THREE.MeshStandardMaterial({
      color: leafColor,
      roughness: 0.88,
      flatShading: true,
    });

    const tiers = [
      { r: 1.32, h: 1.6, y: 1.55 },
      { r: 1.04, h: 1.48, y: 2.38 },
      { r: 0.72, h: 1.26, y: 3.12 },
    ];
    for (let i = 0; i < tiers.length; i += 1) {
      const t = tiers[i];
      const cone = new THREE.Mesh(new THREE.ConeGeometry(t.r, t.h, 7), leafMat);
      cone.position.y = t.y;
      cone.rotation.y = i * 0.52;
      cone.castShadow = true;
      cone.receiveShadow = true;
      body.add(cone);
    }

    root.add(body);
    root.scale.setScalar(scale);
    return { root, body };
  }

  private buildCrystalVisual(scale: number, tint: number): {
    root: THREE.Group;
    body: THREE.Group;
    crystalMeshes: THREE.Mesh[];
  } {
    const root = new THREE.Group();
    const body = new THREE.Group();
    const crystalMeshes: THREE.Mesh[] = [];

    const rockMat = new THREE.MeshStandardMaterial({
      map: this.textures.stoneMap,
      color: '#737c8c',
      roughness: 0.88,
      flatShading: true,
    });

    // Base boulder always remains
    const baseRock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.84, 0), rockMat);
    baseRock.position.y = 0.36;
    baseRock.scale.set(1.15, 0.72, 1.0);
    baseRock.castShadow = true;
    baseRock.receiveShadow = true;
    freezeStaticObject(baseRock);
    root.add(baseRock);

    // Glowing faceted amber-teal crystal spires
    const warmCrystal = tint > 0.35;
    const crystalMat = new THREE.MeshStandardMaterial({
      color: warmCrystal ? '#ffbe4a' : '#5de4d6',
      emissive: warmCrystal ? '#ff7c18' : '#1eb8c4',
      emissiveIntensity: 1.05,
      roughness: 0.22,
      metalness: 0.15,
      flatShading: true,
    });

    const shards = [
      { x: 0, y: 0.95, z: 0, sx: 0.24, sy: 0.85, sz: 0.24, rx: 0.08, rz: -0.05 },
      { x: 0.36, y: 0.76, z: 0.18, sx: 0.18, sy: 0.62, sz: 0.18, rx: 0.28, rz: -0.34 },
      { x: -0.34, y: 0.74, z: 0.12, sx: 0.19, sy: 0.58, sz: 0.19, rx: 0.2, rz: 0.36 },
      { x: 0.08, y: 0.7, z: -0.35, sx: 0.17, sy: 0.52, sz: 0.17, rx: -0.34, rz: 0.1 },
    ];
    for (const s of shards) {
      const spire = new THREE.Mesh(new THREE.OctahedronGeometry(1, 0), crystalMat);
      spire.position.set(s.x, s.y, s.z);
      spire.scale.set(s.sx, s.sy, s.sz);
      spire.rotation.set(s.rx, 0.4, s.rz);
      spire.castShadow = true;
      body.add(spire);
      crystalMeshes.push(spire);
    }

    root.add(body);
    root.scale.setScalar(scale);
    return { root, body, crystalMeshes };
  }

  private buildPropMesh(prop: WorldProp): THREE.Object3D {
    if (prop.kind === 'perimeter_pine') {
      const { root } = this.buildPineVisual(prop.scale, prop.tint, false);
      root.position.set(prop.x, 0, prop.z);
      root.rotation.y = prop.rotation;
      return root;
    }

    if (prop.kind === 'rock') {
      const rock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.55, 0),
        new THREE.MeshStandardMaterial({
          map: this.textures.stoneMap,
          color: '#6e737b',
          roughness: 0.92,
          flatShading: true,
        })
      );
      rock.position.set(prop.x, 0.22 * prop.scale, prop.z);
      rock.scale.set(prop.scale * 1.15, prop.scale * 0.7, prop.scale);
      rock.rotation.y = prop.rotation;
      rock.castShadow = true;
      rock.receiveShadow = true;
      return rock;
    }

    if (prop.kind === 'step_stone') {
      const stone = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.48, 0.09, 7),
        new THREE.MeshStandardMaterial({
          map: this.textures.stoneMap,
          color: '#8e8a80',
          roughness: 0.94,
          flatShading: true,
        })
      );
      stone.position.set(prop.x, 0.03, prop.z);
      stone.scale.set(prop.scale, 1, prop.scale * 0.82);
      stone.rotation.y = prop.rotation;
      stone.receiveShadow = true;
      return stone;
    }

    if (prop.kind === 'log') {
      const log = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.25, 2.2, 7),
        new THREE.MeshStandardMaterial({
          map: this.textures.barkMap,
          color: '#5a3d2b',
          roughness: 0.94,
        })
      );
      log.position.set(prop.x, 0.2, prop.z);
      log.rotation.z = Math.PI / 2;
      log.rotation.y = prop.rotation;
      log.scale.setScalar(prop.scale);
      log.castShadow = true;
      log.receiveShadow = true;
      return log;
    }

    // Grass tufts & alpine wildflowers
    const tuft = new THREE.Group();
    tuft.position.set(prop.x, 0, prop.z);
    tuft.rotation.y = prop.rotation;
    const grassMat = new THREE.MeshStandardMaterial({
      color: prop.tint > 0.5 ? '#587f47' : '#4a703e',
      roughness: 0.92,
      flatShading: true,
    });
    for (let i = 0; i < 3; i += 1) {
      const blade = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.34, 4), grassMat);
      blade.position.set((i - 1) * 0.09, 0.16, (i % 2) * 0.07);
      blade.rotation.z = (i - 1) * 0.24;
      tuft.add(blade);
    }
    if (prop.kind === 'flower') {
      const blossom = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.08, 0),
        new THREE.MeshStandardMaterial({
          color: prop.tint > 0.5 ? '#f5cf52' : '#d198f5',
          emissive: prop.tint > 0.5 ? '#5a3d08' : '#32144a',
          emissiveIntensity: 0.35,
          roughness: 0.7,
        })
      );
      blossom.position.set(0, 0.34, 0.02);
      tuft.add(blossom);
    }
    tuft.scale.setScalar(prop.scale);
    return tuft;
  }

  private buildWispVisual(): WispVisual {
    const root = new THREE.Group();

    const cloakMat = new THREE.MeshStandardMaterial({
      color: '#2c184c',
      emissive: '#6e2ec9',
      emissiveIntensity: 0.95,
      roughness: 0.5,
      flatShading: true,
    });

    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.35, 6), cloakMat);
    tail.rotation.x = Math.PI;
    tail.position.y = 0.82;
    root.add(tail);

    const hood = new THREE.Mesh(new THREE.IcosahedronGeometry(0.34, 0), cloakMat);
    hood.position.y = 1.48;
    root.add(hood);

    const eyeMat = new THREE.MeshBasicMaterial({ color: '#ff94ff' });
    const lEye = new THREE.Mesh(new THREE.SphereGeometry(0.065, 6, 6), eyeMat);
    lEye.position.set(-0.11, 1.48, 0.27);
    const rEye = new THREE.Mesh(new THREE.SphereGeometry(0.065, 6, 6), eyeMat);
    rEye.position.set(0.11, 1.48, 0.27);
    root.add(lEye, rEye);

    const aura = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.textures.glowSprite,
        color: '#a955f7',
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    aura.position.y = 1.15;
    aura.scale.set(2.2, 2.2, 1);
    root.add(aura);

    const orbitGroup = new THREE.Group();
    orbitGroup.position.y = 1.1;
    const shardMat = new THREE.MeshBasicMaterial({ color: '#d896ff' });
    for (let i = 0; i < 2; i += 1) {
      const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.1, 0), shardMat);
      shard.position.set(i === 0 ? 0.62 : -0.62, i === 0 ? 0.14 : -0.14, 0);
      orbitGroup.add(shard);
    }
    root.add(orbitGroup);

    return { root, orbitGroup };
  }

  private rebuildWorld(state: SimState): void {
    while (this.worldGroup.children.length > 0) {
      this.worldGroup.remove(this.worldGroup.children[0]);
    }
    this.nodeVisuals.clear();
    for (const wv of this.wispVisuals.values()) {
      this.scene.remove(wv.root);
    }
    this.wispVisuals.clear();

    for (const prop of state.props) {
      const propObj = this.buildPropMesh(prop);
      freezeStaticSubtree(propObj);
      this.worldGroup.add(propObj);
    }

    for (const node of state.nodes) {
      if (node.kind === 'pine') {
        const built = this.buildPineVisual(node.scale, node.tint, true);
        built.root.position.set(node.x, 0, node.z);
        built.root.rotation.y = node.rotation;
        freezeStaticObject(built.root);
        this.worldGroup.add(built.root);
        this.nodeVisuals.set(node.id, {
          node,
          root: built.root,
          body: built.body,
          baseScale: node.scale,
          crystalMeshes: [],
        });
      } else {
        const built = this.buildCrystalVisual(node.scale, node.tint);
        built.root.position.set(node.x, 0, node.z);
        built.root.rotation.y = node.rotation;
        freezeStaticObject(built.root);
        this.worldGroup.add(built.root);
        this.nodeVisuals.set(node.id, {
          node,
          root: built.root,
          body: built.body,
          baseScale: node.scale,
          crystalMeshes: built.crystalMeshes,
        });
      }
    }

    this.currentSeed = state.seed;
  }

  private spawnBurst(x: number, y: number, z: number, colorHex: string, count: number, speed = 3.2): void {
    let mat = this.burstMats.get(colorHex);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color: colorHex });
      this.burstMats.set(colorHex, mat);
    }
    for (let i = 0; i < count; i += 1) {
      if (this.particles.length >= 110) {
        const old = this.particles.shift();
        if (old) this.scene.remove(old.mesh);
      }
      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.position.set(x, y, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.45 + Math.random() * 0.8);
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vx: Math.cos(ang) * spd,
        vy: 2.2 + Math.random() * 2.8,
        vz: Math.sin(ang) * spd,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.35,
        gravity: 9.2,
      });
    }
  }

  applyEvents(events: readonly SimEvent[]): void {
    if (this.disposed) return;
    for (const ev of events) {
      switch (ev.type) {
        case 'harvest':
          this.spawnBurst(
            ev.x,
            1.1,
            ev.z,
            ev.kind === 'pine' ? '#c89b62' : '#ffcf66',
            ev.depleted ? 12 : 6,
            ev.depleted ? 4.2 : 2.8
          );
          break;
        case 'stoke':
          this.spawnBurst(0, 0.9, 0, '#ff982c', 12, 3.6);
          break;
        case 'pulse':
          this.pulseRingAge = 0;
          this.pulseRingMaxRadius = ev.radius;
          this.pulseRingMesh.position.set(ev.x, 0.16, ev.z);
          this.pulseRingMesh.visible = true;
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.16);
          this.spawnBurst(ev.x, 0.8, ev.z, '#ffbe4a', 14, 5.2);
          break;
        case 'wisp_banish':
          this.spawnBurst(ev.x, 1.1, ev.z, '#d084ff', 14, 4.8);
          break;
        case 'upgrade':
          this.spawnBurst(ev.x, 1.2, ev.z, '#ffe17d', 18, 4.6);
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.14);
          break;
        case 'dawn':
          this.spawnBurst(ev.x, 1.5, ev.z, '#ffe49e', 16, 4.2);
          break;
        case 'damage':
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.28);
          this.spawnBurst(ev.x, 1.0, ev.z, '#ff5959', 8, 3.5);
          break;
        case 'gameover':
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.35);
          break;
      }
    }
  }

  private updateAtmosphere(timeOfDay: number): void {
    const t = ((timeOfDay % 1) + 1) % 1;
    let a = SKY_KEYFRAMES[SKY_KEYFRAMES.length - 1];
    let b = SKY_KEYFRAMES[0];
    let span = 1 - a.t + b.t;
    let local = t >= a.t ? (t - a.t) / span : (1 - a.t + t) / span;

    for (let i = 0; i < SKY_KEYFRAMES.length - 1; i += 1) {
      if (t >= SKY_KEYFRAMES[i].t && t <= SKY_KEYFRAMES[i + 1].t) {
        a = SKY_KEYFRAMES[i];
        b = SKY_KEYFRAMES[i + 1];
        span = b.t - a.t;
        local = (t - a.t) / span;
        break;
      }
    }

    const ease = local * local * (3 - 2 * local);

    this.skyUniforms.uZenithColor.value.copy(a.zenith).lerp(b.zenith, ease);
    this.skyUniforms.uHorizonColor.value.copy(a.horizon).lerp(b.horizon, ease);
    this.fog.color.copy(a.fog).lerp(b.fog, ease);

    this.tempColorA.copy(a.sun).lerp(b.sun, ease);
    this.sunLight.color.copy(this.tempColorA);
    this.sunLight.intensity = THREE.MathUtils.lerp(a.sunIntensity, b.sunIntensity, ease);
    this.skyUniforms.uSunColor.value.copy(this.tempColorA);

    this.hemiLight.color.copy(a.hemiSky).lerp(b.hemiSky, ease);
    this.hemiLight.groundColor.copy(a.hemiGround).lerp(b.hemiGround, ease);
    this.hemiLight.intensity = THREE.MathUtils.lerp(a.hemiIntensity, b.hemiIntensity, ease);

    const starOp = THREE.MathUtils.lerp(a.stars, b.stars, ease);
    this.starMaterial.opacity = starOp * (0.88 + Math.sin(this.clockSec * 1.9) * 0.12);
    this.starPoints.visible = starOp > 0.02;

    // Arc sun across afternoon/dusk/dawn and moon across night
    const isNight = t >= 0.52 && t < 0.87;
    // Night arc runs 1 -> 0 so it meets the day arc's endpoints (1 at dusk, 0 at dawn) without a jump
    const arcPhase = isNight
      ? 1 - (t - 0.52) / 0.35
      : ((t + 0.13) % 1) / 0.65;
    const elev = Math.max(0.18, Math.sin(Math.min(1, arcPhase) * Math.PI) * 0.92);
    const azim = -0.9 + arcPhase * 1.8;
    const sx = Math.sin(azim) * 26;
    const sy = 6 + elev * 22;
    const sz = -18 + Math.cos(azim) * 4;
    this.sunLight.position.set(sx, sy, sz);
    this.skyUniforms.uSunDir.value.set(sx, sy, sz).normalize();
    this.skyUniforms.uSunStrength.value = isNight ? 0.52 : 1.05;
  }

  private updateCampfire(state: SimState, dt: number): void {
    const fuelRatio = Math.max(0, Math.min(1, state.fire.fuel / Math.max(1, state.fire.maxFuel)));
    const stokeBoost = state.fire.stokeFlash > 0 ? 1 + state.fire.stokeFlash * 0.55 : 1;
    const flicker =
      1 +
      Math.sin(this.clockSec * 11.4) * 0.07 +
      Math.sin(this.clockSec * 23.1 + 1.4) * 0.045;

    const hearthScale = 1 + (state.fire.hearthLevel - 1) * 0.16;
    const flameScale = (fuelRatio > 0.01 ? 0.32 + fuelRatio * 0.85 : 0.02) * stokeBoost * hearthScale;

    for (let i = 0; i < this.fireFlames.length; i += 1) {
      const f = this.fireFlames[i];
      const wave = 1 + Math.sin(this.clockSec * (9.5 + i * 2.3) + i * 1.7) * 0.14;
      f.visible = fuelRatio > 0.01;
      f.scale.set(flameScale * (0.94 + (i % 2) * 0.08), flameScale * wave, flameScale);
      f.rotation.y = this.clockSec * (i % 2 === 0 ? 1.1 : -1.3) + i;
    }

    const coalMat = this.coalMesh.material as THREE.MeshStandardMaterial;
    coalMat.emissiveIntensity = (0.35 + fuelRatio * 1.85) * flicker;

    const nightBoost = state.phase === 'night' ? 1.35 : state.phase === 'dusk' ? 1.15 : 0.92;
    this.fireLight.intensity = (fuelRatio > 0.01 ? 10 + fuelRatio * 34 : 1.5) * hearthScale * stokeBoost * flicker * nightBoost;
    this.fireLight.distance = Math.max(6, state.fire.lightRadius * 2.25);
    this.fireFillLight.intensity = (fuelRatio > 0.01 ? 4 + fuelRatio * 9 : 0.6) * flicker;

    this.hearthTier2Group.visible = state.fire.hearthLevel >= 2;
    this.hearthTier3Group.visible = state.fire.hearthLevel >= 3;

    // Safe warmth ring (geometry lies on XZ plane, so scale X and Z!)
    const ringScale = Math.max(1.5, state.fire.lightRadius);
    this.safeRingMesh.scale.set(ringScale, 1, ringScale);
    const ringMat = this.safeRingMesh.material as THREE.MeshBasicMaterial;
    ringMat.opacity =
      state.fire.fuel > 1
        ? (state.phase === 'night' ? 0.34 : state.phase === 'dusk' ? 0.26 : 0.16)
        : 0.04;

    const decalScale = (0.68 + fuelRatio * 0.78) * hearthScale * (0.97 + flicker * 0.03);
    this.fireGlowDecal.scale.set(decalScale, 1, decalScale);
    (this.fireGlowDecal.material as THREE.MeshBasicMaterial).opacity = fuelRatio > 0.01 ? 0.28 + fuelRatio * 0.42 : 0.05;

    // Rising ember sparks
    for (const e of this.embers) {
      e.height += dt * e.speed * (0.65 + fuelRatio * 0.75);
      e.angle += dt * e.drift;
      if (e.height > 4.4) {
        e.height = 0.25;
      }
      const progress = e.height / 4.4;
      const r = e.radius * (1 + progress * 1.45);
      e.sprite.position.set(Math.cos(e.angle) * r, e.height, Math.sin(e.angle) * r);
      e.sprite.visible = fuelRatio > 0.02;
      (e.sprite.material as THREE.SpriteMaterial).opacity =
        (1 - progress) * (0.35 + fuelRatio * 0.65);
    }
  }

  private updateRanger(state: SimState): void {
    const p = state.player;
    this.playerRoot.position.set(p.x, 0, p.z);
    this.playerRoot.rotation.y = p.yaw;

    const speedRatio = Math.min(1, Math.hypot(p.vx, p.vz) / 6.2);
    const stride = Math.sin(p.walkPhase) * 0.58 * speedRatio;
    this.leftLeg.rotation.x = stride;
    this.rightLeg.rotation.x = -stride;
    this.leftArm.rotation.x = -stride * 0.75;

    if (p.swingVisualTimer > 0) {
      const swingProgress = 1 - p.swingVisualTimer / 0.28;
      this.rightArm.rotation.x = -Math.sin(swingProgress * Math.PI) * 1.45;
    } else if (p.hasTorch) {
      this.rightArm.rotation.x = -0.62 + stride * 0.25;
    } else {
      this.rightArm.rotation.x = stride * 0.75;
    }

    this.playerBody.position.y = Math.abs(Math.sin(p.walkPhase)) * 0.07 * speedRatio;
    this.playerBody.rotation.x = speedRatio * 0.08;

    // Hurt tint flash
    if (p.hurtFlash > 0) {
      this.playerCloakMat.emissive.set('#b82020');
      this.playerCloakMat.emissiveIntensity = p.hurtFlash * 1.8;
    } else {
      this.playerCloakMat.emissive.set('#000000');
      this.playerCloakMat.emissiveIntensity = 0;
    }

    // Crafted handheld Torch
    this.torchGroup.visible = p.hasTorch;
    if (p.hasTorch) {
      const flick = 0.9 + Math.sin(this.clockSec * 15) * 0.14;
      this.torchFlame.scale.set(flick, 0.85 + flick * 0.25, flick);
      this.torchLight.intensity = 12 * flick;
    } else {
      this.torchLight.intensity = 0;
    }
  }

  private updateNodes(state: SimState): void {
    for (const node of state.nodes) {
      const vis = this.nodeVisuals.get(node.id);
      if (!vis) continue;

      if (node.hp <= 0) {
        const regrow = Math.max(0, 1 - node.respawnTimer / Math.max(1, node.maxRespawn));
        if (regrow > 0.75) {
          const sprout = (regrow - 0.75) / 0.25;
          vis.body.visible = true;
          vis.body.scale.setScalar(0.12 + sprout * 0.88);
        } else {
          vis.body.visible = false;
        }
      } else {
        vis.body.visible = true;
        vis.body.scale.setScalar(1);

        if (node.kind === 'pine') {
          const sway = Math.sin(this.clockSec * 1.45 + node.x * 0.45) * 0.022;
          const hitWobble = node.hitFlash > 0 ? Math.sin(node.hitFlash * 48) * 0.15 : 0;
          vis.body.rotation.z = sway + hitWobble;
        } else {
          const pulse = 0.85 + Math.sin(this.clockSec * 2.6 + node.id) * 0.35;
          const nightExtra = state.phase === 'night' || state.phase === 'dusk' ? 0.5 : 0;
          for (const cm of vis.crystalMeshes) {
            const mat = cm.material as THREE.MeshStandardMaterial;
            mat.emissiveIntensity = pulse + nightExtra + node.hitFlash * 2.4;
          }
          vis.body.rotation.z = node.hitFlash > 0 ? Math.sin(node.hitFlash * 52) * 0.12 : 0;
        }
      }
    }
  }

  private updateWisps(state: SimState): void {
    const aliveIds = new Set<number>();
    for (const wisp of state.wisps) {
      aliveIds.add(wisp.id);
      let vis = this.wispVisuals.get(wisp.id);
      if (!vis) {
        vis = this.buildWispVisual();
        this.scene.add(vis.root);
        this.wispVisuals.set(wisp.id, vis);
      }
      const hover = Math.sin(wisp.phase * 1.4) * 0.18;
      vis.root.position.set(wisp.x, hover, wisp.z);
      vis.root.rotation.y = Math.atan2(state.player.x - wisp.x, state.player.z - wisp.z);
      vis.orbitGroup.rotation.y = wisp.phase * 1.8;
    }

    for (const [id, vis] of this.wispVisuals.entries()) {
      if (!aliveIds.has(id)) {
        this.scene.remove(vis.root);
        vis.root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) obj.geometry.dispose();
          ((obj as THREE.Mesh).material as THREE.Material | undefined)?.dispose();
        });
        this.wispVisuals.delete(id);
      }
    }
  }

  private updateEffects(dt: number): void {
    if (this.pulseRingAge < 1) {
      this.pulseRingAge = Math.min(1, this.pulseRingAge + dt * 2.6);
      const r = 0.6 + this.pulseRingAge * this.pulseRingMaxRadius;
      this.pulseRingMesh.scale.set(r, 1, r);
      this.pulseRingMat.opacity = (1 - this.pulseRingAge) * 0.88;
      if (this.pulseRingAge >= 1) {
        this.pulseRingMesh.visible = false;
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const pt = this.particles[i];
      pt.life += dt;
      if (pt.life >= pt.maxLife) {
        this.scene.remove(pt.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      pt.vy -= pt.gravity * dt;
      pt.mesh.position.x += pt.vx * dt;
      pt.mesh.position.y = Math.max(0.06, pt.mesh.position.y + pt.vy * dt);
      pt.mesh.position.z += pt.vz * dt;
      pt.mesh.rotation.x += dt * 6;
      pt.mesh.rotation.y += dt * 4;
      const scale = 1 - pt.life / pt.maxLife;
      pt.mesh.scale.setScalar(Math.max(0.01, scale));
    }
  }

  private updateCamera(state: SimState, dt: number): void {
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.4);
    const shakeX = this.shakeIntensity > 0 ? (Math.random() - 0.5) * this.shakeIntensity : 0;
    const shakeY = this.shakeIntensity > 0 ? (Math.random() - 0.5) * this.shakeIntensity : 0;

    if (state.mode === 'title') {
      const orbitAng = Math.sin(this.clockSec * 0.22) * 0.24;
      this.desiredCameraPos.set(Math.sin(orbitAng) * 14.8, 9.2, Math.cos(orbitAng) * 14.8);
      this.cameraTarget.set(0, 1.35, 0.2);
      this.camera.position.lerp(this.desiredCameraPos, Math.min(1, dt * 3));
      this.camera.lookAt(this.cameraTarget);
      return;
    }

    // Smooth elevated 3/4 follow camera slightly anchored toward hearth with scenic mountain horizon
    const followX = state.player.x * 0.84;
    const followZ = state.player.z * 0.84;
    this.desiredCameraPos.set(followX + shakeX, 9.5 + shakeY, followZ + 13.4);
    this.camera.position.lerp(this.desiredCameraPos, Math.min(1, dt * 6.5));

    this.desiredTarget.set(followX, 1.25, followZ - 0.8);
    this.cameraTarget.lerp(this.desiredTarget, Math.min(1, dt * 8));
    this.camera.lookAt(this.cameraTarget);
  }

  render(state: SimState, dt: number): void {
    if (this.disposed) return;
    if (this.currentSeed !== state.seed) {
      this.rebuildWorld(state);
    }
    this.clockSec += dt;

    this.updateAtmosphere(state.timeOfDay);
    this.updateCampfire(state, dt);
    this.updateRanger(state);
    this.updateNodes(state);
    this.updateWisps(state);
    this.updateEffects(dt);
    this.updateCamera(state, dt);

    this.renderer.render(this.scene, this.camera);
  }

  resize(): void {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.fov = resolveCameraFov(BASE_CAMERA_FOV, aspect);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(
      clampPixelRatio(window.devicePixelRatio, this.renderTier.maxPixelRatio)
    );
    this.renderer.setSize(w, h);
  }

  getCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  getRenderTier(): Readonly<RenderTier> {
    return this.renderTier;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    disposeThreeResources({
      scene: this.scene,
      renderer: this.renderer,
      extraGeometries: [this.particleGeo],
      extraMaterials: this.burstMats.values(),
      extraTextures: [
        this.textures.groundMap,
        this.textures.groundBump,
        this.textures.barkMap,
        this.textures.stoneMap,
        this.textures.glowSprite,
      ],
    });

    this.nodeVisuals.clear();
    this.wispVisuals.clear();
    this.particles.length = 0;
    this.burstMats.clear();
    this.embers.length = 0;
    this.fireFlames.length = 0;
  }

  getRendererInfo(): string {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
    }
    return String(gl.getParameter(gl.RENDERER));
  }
}

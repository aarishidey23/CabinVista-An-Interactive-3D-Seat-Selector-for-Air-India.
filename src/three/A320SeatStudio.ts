import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CabinClass, computeRowZ, SEAT_BY_ID, SEAT_DATA } from '../data/seats';

export type StudioMode = 'exterior' | 'cabin';

export interface HoverInfo {
  seatId: string;
  label: string;
  x: number;
  y: number;
}

export interface StudioCallbacks {
  onSeatSelect: (seatId: string) => void;
  onSeatHover: (info: HoverInfo | null) => void;
  onWebGLUnsupported?: () => void;
}

interface SeatObjectRefs {
  cushionMat: THREE.MeshStandardMaterial;
  backMat: THREE.MeshStandardMaterial;
  outlineMesh: THREE.LineSegments;
  baseColor: number;
}

interface CameraAnim {
  startTime: number;
  duration: number;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
}

const FUSELAGE_RADIUS = 2.28;
const FUSELAGE_LENGTH = 32.5;
const FUSELAGE_CENTER_Z = 1.4;
const AIRCRAFT_TARGET = new THREE.Vector3(0, 0.2, 1.4);
const _tempVec = new THREE.Vector3();
const _tempDir = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export class A320SeatStudio {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private callbacks: StudioCallbacks;
  private isSoftwareGl: boolean;
  private prefersReducedMotion: boolean;

  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private controls: OrbitControls;

  private aircraftGroup: THREE.Group;
  private upperFuselageGroup: THREE.Group;
  private cabinInteriorGroup: THREE.Group;
  private engineFans: THREE.Group[] = [];
  private seatMeshes: THREE.Mesh[] = [];
  private seatObjects: Record<string, SeatObjectRefs> = {};

  private matUpperFuselage!: THREE.MeshStandardMaterial;
  private matDarkGlassUpper!: THREE.MeshStandardMaterial;
  private matWordmarkStarboard!: THREE.MeshStandardMaterial;
  private matWordmarkPort!: THREE.MeshStandardMaterial;
  private wordmarkRedrawHandlers: Array<() => void> = [];

  private disposableGeometries: THREE.BufferGeometry[] = [];
  private disposableMaterials: THREE.Material[] = [];
  private disposableTextures: THREE.Texture[] = [];

  private mode: StudioMode = 'exterior';
  private selectedSeatId: string | null = null;
  private hoveredSeatId: string | null = null;
  private roofOpacity = 1;
  private targetRoofOpacity = 1;
  private cameraAnim: CameraAnim | null = null;

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private pointerDownPos: { x: number; y: number } | null = null;
  private lastHoverRaycast = 0;

  private frameId = 0;
  private lastFrameTime = performance.now();
  private disposed = false;
  private contextLost = false;
  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, canvas: HTMLCanvasElement, callbacks: StudioCallbacks) {
    this.container = container;
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    this.scene = new THREE.Scene();

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 250);

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: !this.isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      this.callbacks.onWebGLUnsupported?.();
      throw new Error('WebGL unavailable');
    }

    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;

    this.scene.environment = this.buildStudioEnvMap();
    this.setupLighting();

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.07;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.9;
    this.controls.panSpeed = 0.75;
    this.controls.minDistance = 7;
    this.controls.maxDistance = 90;
    this.controls.maxPolarAngle = Math.PI * 0.49;

    this.controls.addEventListener('start', this.handleControlsStart);

    this.aircraftGroup = new THREE.Group();
    this.scene.add(this.aircraftGroup);

    this.upperFuselageGroup = new THREE.Group();
    this.aircraftGroup.add(this.upperFuselageGroup);

    this.cabinInteriorGroup = new THREE.Group();
    this.aircraftGroup.add(this.cabinInteriorGroup);

    this.buildAircraftAndCabin();

    this.camera.position.copy(this.getFittedExteriorCamPos());
    this.controls.target.copy(AIRCRAFT_TARGET);
    this.controls.update();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.resizeObserver = new ResizeObserver(this.handleResize);
    this.resizeObserver.observe(this.container);

    this.tick();
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.disposableGeometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.disposableMaterials.push(mat);
    return mat;
  }

  private trackTex<T extends THREE.Texture>(tex: T): T {
    this.disposableTextures.push(tex);
    return tex;
  }

  private buildStudioEnvMap(): THREE.Texture {
    const envCanvas = document.createElement('canvas');
    envCanvas.width = 512;
    envCanvas.height = 256;
    const ctx = envCanvas.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#F5F3EE');
    grad.addColorStop(0.38, '#DEDAD2');
    grad.addColorStop(0.55, '#B6B0A6');
    grad.addColorStop(1.0, '#6E6A63');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(96, 18, 320, 42);

    ctx.fillStyle = 'rgba(255, 252, 246, 0.75)';
    ctx.fillRect(40, 78, 90, 55);

    const envTex = new THREE.CanvasTexture(envCanvas);
    envTex.mapping = THREE.EquirectangularReflectionMapping;
    envTex.colorSpace = THREE.SRGBColorSpace;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const rt = pmrem.fromEquirectangular(envTex);
    envTex.dispose();
    pmrem.dispose();
    return this.trackTex(rt.texture);
  }

  private setupLighting(): void {
    const hemiLight = new THREE.HemisphereLight(0xf6f4ef, 0x827d75, 0.8);
    hemiLight.position.set(0, 35, 0);
    this.scene.add(hemiLight);

    const overheadLight = new THREE.DirectionalLight(0xfffdf8, 0.85);
    overheadLight.position.set(6, 36, 8);
    overheadLight.castShadow = !this.isSoftwareGl;
    overheadLight.shadow.mapSize.width = 2048;
    overheadLight.shadow.mapSize.height = 2048;
    overheadLight.shadow.camera.near = 6;
    overheadLight.shadow.camera.far = 95;
    const sd = 32;
    overheadLight.shadow.camera.left = -sd;
    overheadLight.shadow.camera.right = sd;
    overheadLight.shadow.camera.top = sd;
    overheadLight.shadow.camera.bottom = -sd;
    overheadLight.shadow.bias = -0.0004;
    this.scene.add(overheadLight);

    const sideLight = new THREE.DirectionalLight(0xfaf7f2, 0.58);
    sideLight.position.set(-24, 12, -18);
    this.scene.add(sideLight);

    const rimLight = new THREE.DirectionalLight(0xffffff, 0.28);
    rimLight.position.set(18, 10, 26);
    this.scene.add(rimLight);

    const floorMesh = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(150, 150)),
      this.trackMat(new THREE.ShadowMaterial({ opacity: 0.16 })),
    );
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -3.6;
    floorMesh.receiveShadow = true;
    this.scene.add(floorMesh);
  }

  private createFuselageLiveryTexture(): THREE.CanvasTexture {
    const w = 2048;
    const h = 1024;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = '#F3F1EC';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(130, 125, 118, 0.16)';
    ctx.lineWidth = 2;
    for (let x = 120; x < w; x += 180) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    ctx.fillStyle = '#C59B27';
    ctx.fillRect(0, h * 0.44, w, 6);
    ctx.fillRect(0, h * 0.56, w, 6);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    return this.trackTex(tex);
  }

  private createSideWordmarkTexture(isStarboard: boolean): THREE.CanvasTexture {
    const w = 256;
    const h = 1024;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5);
      ctx.rotate(isStarboard ? Math.PI / 2 : -Math.PI / 2);

      ctx.fillStyle = '#8C1124';
      ctx.font = '700 84px "Outfit", "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('AIR INDIA', 0, -6);

      ctx.fillStyle = '#C59B27';
      ctx.fillRect(-245, 48, 490, 7);
      ctx.restore();
      tex.needsUpdate = true;
    };

    draw();
    this.wordmarkRedrawHandlers.push(draw);
    return this.trackTex(tex);
  }

  private createTextTexture(
    text: string,
    opts: { width?: number; height?: number; color?: string; font?: string } = {},
  ): THREE.CanvasTexture {
    const w = opts.width ?? 256;
    const h = opts.height ?? 128;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = opts.color ?? '#8C1124';
    ctx.font = opts.font ?? '600 40px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    return this.trackTex(tex);
  }

  private buildFlightAttendantFigure(
    matUniformCrimson: THREE.MeshStandardMaterial,
    matGold: THREE.MeshStandardMaterial,
    matSkin: THREE.MeshStandardMaterial,
    matHair: THREE.MeshStandardMaterial,
    matShoes: THREE.MeshStandardMaterial,
  ): THREE.Group {
    const crew = new THREE.Group();

    // Base shoes / feet
    const shoeGeo = this.trackGeo(new THREE.BoxGeometry(0.09, 0.05, 0.16));
    [-0.065, 0.065].forEach((sx) => {
      const shoe = new THREE.Mesh(shoeGeo, matShoes);
      shoe.position.set(sx, 0.025, -0.02);
      crew.add(shoe);
    });

    // Draped crimson saree skirt (lower body)
    const skirtGeo = this.trackGeo(new THREE.CylinderGeometry(0.11, 0.155, 0.72, 20));
    const skirt = new THREE.Mesh(skirtGeo, matUniformCrimson);
    skirt.position.set(0, 0.4, 0);
    skirt.castShadow = true;
    crew.add(skirt);

    // Gold saree hemline border
    const hemGeo = this.trackGeo(new THREE.CylinderGeometry(0.152, 0.157, 0.055, 20));
    const hem = new THREE.Mesh(hemGeo, matGold);
    hem.position.set(0, 0.07, 0);
    crew.add(hem);

    // Sculpted waist & blouse torso
    const torsoGeo = this.trackGeo(new THREE.CylinderGeometry(0.135, 0.105, 0.42, 20));
    const torso = new THREE.Mesh(torsoGeo, matUniformCrimson);
    torso.position.set(0, 0.96, 0);
    torso.castShadow = true;
    crew.add(torso);

    // Diagonal gold-trimmed saree pallu sash across shoulder
    const sashGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.46, 0.25));
    const sash = new THREE.Mesh(sashGeo, matGold);
    sash.position.set(-0.02, 0.97, 0.005);
    sash.rotation.z = 0.36;
    crew.add(sash);

    // Arms in welcoming / service pose
    const armGeo = this.trackGeo(new THREE.CylinderGeometry(0.036, 0.03, 0.36, 12));
    const handGeo = this.trackGeo(new THREE.SphereGeometry(0.034, 12, 12));
    [-1, 1].forEach((side) => {
      const arm = new THREE.Mesh(armGeo, matUniformCrimson);
      arm.position.set(side * 0.165, 0.94, -0.06);
      arm.rotation.z = side * 0.22;
      arm.rotation.x = -0.32;
      crew.add(arm);

      const hand = new THREE.Mesh(handGeo, matSkin);
      hand.position.set(side * 0.19, 0.78, -0.14);
      crew.add(hand);
    });

    // Neck & Head
    const neck = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.042, 0.048, 0.08, 12)),
      matSkin,
    );
    neck.position.set(0, 1.2, 0);
    crew.add(neck);

    const head = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(0.105, 20, 18)),
      matSkin,
    );
    head.position.set(0, 1.31, 0);
    head.castShadow = true;
    crew.add(head);

    // Hair crown + neat chignon bun + gold hair band
    const hairCrown = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(0.11, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.58)),
      matHair,
    );
    hairCrown.position.set(0, 1.32, 0.015);
    hairCrown.rotation.x = 0.28;
    crew.add(hairCrown);

    const hairBun = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(0.058, 14, 14)),
      matHair,
    );
    hairBun.position.set(0, 1.29, 0.115);
    crew.add(hairBun);

    const hairPin = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.056, 0.009, 8, 18)),
      matGold,
    );
    hairPin.position.set(0, 1.29, 0.105);
    crew.add(hairPin);

    return crew;
  }

  private buildServiceTrolley(
    matMetal: THREE.MeshStandardMaterial,
    matCrimson: THREE.MeshStandardMaterial,
    matGold: THREE.MeshStandardMaterial,
    matDarkTrim: THREE.MeshStandardMaterial,
  ): THREE.Group {
    const cart = new THREE.Group();

    const body = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.36, 0.78, 0.68)),
      matMetal,
    );
    body.position.set(0, 0.45, 0);
    body.castShadow = true;
    cart.add(body);

    const sideBand = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.37, 0.1, 0.685)),
      matCrimson,
    );
    sideBand.position.set(0, 0.72, 0);
    cart.add(sideBand);

    const topTray = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.38, 0.03, 0.72)),
      matDarkTrim,
    );
    topTray.position.set(0, 0.855, 0);
    cart.add(topTray);

    // Coffee carafe & cups on top tray
    const carafe = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.045, 0.055, 0.13, 14)),
      matCrimson,
    );
    carafe.position.set(-0.07, 0.935, -0.14);
    cart.add(carafe);

    const lid = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.02, 14)),
      matGold,
    );
    lid.position.set(-0.07, 1.005, -0.14);
    cart.add(lid);

    const cupGeo = this.trackGeo(new THREE.CylinderGeometry(0.032, 0.024, 0.06, 12));
    const cupMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xfdf9f2, roughness: 0.4 }));
    [0.08, 0.18].forEach((cz) => {
      const cup = new THREE.Mesh(cupGeo, cupMat);
      cup.position.set(0.07, 0.9, cz);
      cart.add(cup);
    });

    // Caster wheels
    const wheelGeo = this.trackGeo(new THREE.CylinderGeometry(0.035, 0.035, 0.025, 12));
    [
      [-0.14, -0.26],
      [0.14, -0.26],
      [-0.14, 0.26],
      [0.14, 0.26],
    ].forEach(([wx, wz]) => {
      const wheel = new THREE.Mesh(wheelGeo, matDarkTrim);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 0.035, wz);
      cart.add(wheel);
    });

    return cart;
  }

  private buildAircraftAndCabin(): void {
    const liveryTex = this.createFuselageLiveryTexture();

    const matPearlFuselage = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: liveryTex,
        roughness: 0.24,
        metalness: 0.16,
        envMapIntensity: 0.9,
      }),
    );

    this.matUpperFuselage = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: liveryTex,
        roughness: 0.24,
        metalness: 0.16,
        envMapIntensity: 0.9,
        transparent: true,
        opacity: 1,
      }),
    );

    const matPearlWing = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xece9e2,
        roughness: 0.30,
        metalness: 0.20,
        envMapIntensity: 0.8,
      }),
    );

    const matCrimson = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8c1124,
        roughness: 0.28,
        metalness: 0.15,
        envMapIntensity: 0.85,
      }),
    );

    const matGold = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc59b27,
        roughness: 0.24,
        metalness: 0.72,
        envMapIntensity: 1.0,
      }),
    );

    const matBrushedSilver = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd8d6d0,
        roughness: 0.22,
        metalness: 0.86,
        envMapIntensity: 1.15,
      }),
    );

    const matDarkGlass = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x131820,
        roughness: 0.08,
        metalness: 0.25,
        envMapIntensity: 1.4,
      }),
    );

    this.matDarkGlassUpper = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x131820,
        roughness: 0.08,
        metalness: 0.25,
        envMapIntensity: 1.4,
        transparent: true,
        opacity: 1,
      }),
    );

    const matCabinFloor = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xe6dfd2, roughness: 0.88 }));
    const matAisleCarpet = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x6e1423, roughness: 0.92 }));
    const matCabinWall = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf2ede4, roughness: 0.7 }));
    const matGalleyCounter = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xdfd9cd, roughness: 0.55 }));
    const matGalleyDoor = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xc8c3ba, roughness: 0.35, metalness: 0.55 }),
    );
    const matDarkTrim = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x252830, roughness: 0.45 }));

    // 1. Fuselage & Empennage
    const lowerShellGeo = this.trackGeo(
      new THREE.CylinderGeometry(
        FUSELAGE_RADIUS,
        FUSELAGE_RADIUS,
        FUSELAGE_LENGTH,
        48,
        1,
        false,
        -Math.PI * 0.48,
        Math.PI * 0.96,
      ),
    );
    const lowerShell = new THREE.Mesh(lowerShellGeo, matPearlFuselage);
    lowerShell.rotation.x = Math.PI / 2;
    lowerShell.position.set(0, 0, FUSELAGE_CENTER_Z);
    lowerShell.castShadow = true;
    lowerShell.receiveShadow = true;
    this.aircraftGroup.add(lowerShell);

    const upperShellGeo = this.trackGeo(
      new THREE.CylinderGeometry(
        FUSELAGE_RADIUS,
        FUSELAGE_RADIUS,
        FUSELAGE_LENGTH,
        48,
        1,
        false,
        Math.PI * 0.48,
        Math.PI * 1.04,
      ),
    );
    const upperShell = new THREE.Mesh(upperShellGeo, this.matUpperFuselage);
    upperShell.rotation.x = Math.PI / 2;
    upperShell.position.set(0, 0, FUSELAGE_CENTER_Z);
    upperShell.castShadow = true;
    this.upperFuselageGroup.add(upperShell);

    // Crisp curved "AIR INDIA" wordmark decals on both forward sides above cabin windows
    const decalRadius = FUSELAGE_RADIUS + 0.015;
    const decalLength = 7.4;
    const decalArc = Math.PI * 0.16;

    const starboardDecalGeo = this.trackGeo(
      new THREE.CylinderGeometry(decalRadius, decalRadius, decalLength, 24, 1, true, Math.PI * 0.61, decalArc),
    );
    this.matWordmarkStarboard = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.createSideWordmarkTexture(true),
        transparent: true,
        opacity: 1,
        roughness: 0.28,
        metalness: 0.08,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    const starboardDecal = new THREE.Mesh(starboardDecalGeo, this.matWordmarkStarboard);
    starboardDecal.rotation.x = Math.PI / 2;
    starboardDecal.position.set(0, 0, -10.2);
    this.upperFuselageGroup.add(starboardDecal);

    const portDecalGeo = this.trackGeo(
      new THREE.CylinderGeometry(decalRadius, decalRadius, decalLength, 24, 1, true, Math.PI * 1.23, decalArc),
    );
    this.matWordmarkPort = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.createSideWordmarkTexture(false),
        transparent: true,
        opacity: 1,
        roughness: 0.28,
        metalness: 0.08,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    const portDecal = new THREE.Mesh(portDecalGeo, this.matWordmarkPort);
    portDecal.rotation.x = Math.PI / 2;
    portDecal.position.set(0, 0, -10.2);
    this.upperFuselageGroup.add(portDecal);

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!this.disposed) {
          this.wordmarkRedrawHandlers.forEach((redraw) => redraw());
        }
      });
    }

    const noseZ = FUSELAGE_CENTER_Z - FUSELAGE_LENGTH / 2; // -14.85
    const aftZ = FUSELAGE_CENTER_Z + FUSELAGE_LENGTH / 2; // +17.65

    const nosePoints: THREE.Vector2[] = [];
    for (let i = 0; i <= 22; i++) {
      const t = i / 22;
      const r = FUSELAGE_RADIUS * Math.pow(Math.cos(t * Math.PI * 0.5), 0.74);
      const y = t * 5.6;
      nosePoints.push(new THREE.Vector2(Math.max(0.01, r), y));
    }
    const noseUpper = new THREE.Mesh(
      this.trackGeo(new THREE.LatheGeometry(nosePoints, 48)),
      this.matUpperFuselage,
    );
    noseUpper.rotation.x = -Math.PI / 2;
    noseUpper.position.set(0, 0, noseZ);
    noseUpper.castShadow = true;
    this.upperFuselageGroup.add(noseUpper);

    const noseChin = new THREE.Mesh(
      this.trackGeo(new THREE.LatheGeometry(nosePoints, 36, -Math.PI * 0.46, Math.PI * 0.92)),
      matPearlFuselage,
    );
    noseChin.rotation.x = -Math.PI / 2;
    noseChin.position.set(0, 0, noseZ);
    this.aircraftGroup.add(noseChin);

    const paneAngles = [-0.58, -0.34, -0.11, 0.11, 0.34, 0.58];
    const paneGeo = this.trackGeo(new THREE.BoxGeometry(0.4, 0.48, 0.08));
    paneAngles.forEach((ang) => {
      const pane = new THREE.Mesh(paneGeo, this.matDarkGlassUpper);
      const r = 1.88;
      pane.position.set(Math.sin(ang) * r, 0.74, noseZ - 1.7 + Math.abs(ang) * 0.68);
      pane.rotation.y = -ang * 0.88;
      pane.rotation.x = -0.36;
      this.upperFuselageGroup.add(pane);
    });

    const tailPoints: THREE.Vector2[] = [];
    for (let i = 0; i <= 18; i++) {
      const t = i / 18;
      const r = FUSELAGE_RADIUS * (1 - t * 0.87);
      const y = t * 7.0;
      tailPoints.push(new THREE.Vector2(Math.max(0.16, r), y));
    }
    const tailCone = new THREE.Mesh(
      this.trackGeo(new THREE.LatheGeometry(tailPoints, 44)),
      matCrimson,
    );
    tailCone.rotation.x = Math.PI / 2;
    tailCone.position.set(0, 0, aftZ);
    tailCone.castShadow = true;
    this.aircraftGroup.add(tailCone);

    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0);
    finShape.lineTo(4.9, 0);
    finShape.lineTo(6.3, 5.8);
    finShape.lineTo(4.0, 5.8);
    finShape.lineTo(0, 0.9);
    finShape.closePath();

    const finGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(finShape, {
        depth: 0.25,
        bevelEnabled: true,
        bevelThickness: 0.04,
        bevelSize: 0.04,
        bevelSegments: 2,
      }),
    );
    finGeo.translate(0, 0, -0.125);
    const finMesh = new THREE.Mesh(finGeo, matCrimson);
    finMesh.rotation.y = -Math.PI / 2;
    finMesh.position.set(0, 1.15, aftZ + 0.1);
    finMesh.castShadow = true;
    this.aircraftGroup.add(finMesh);

    const tailGoldShape = new THREE.Shape();
    tailGoldShape.moveTo(0.95, 0.65);
    tailGoldShape.lineTo(1.42, 0.65);
    tailGoldShape.lineTo(4.65, 5.48);
    tailGoldShape.lineTo(4.18, 5.48);
    tailGoldShape.closePath();
    const tailGoldGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(tailGoldShape, { depth: 0.28, bevelEnabled: false }),
    );
    tailGoldGeo.translate(0, 0, -0.14);
    const tailGoldMesh = new THREE.Mesh(tailGoldGeo, matGold);
    tailGoldMesh.rotation.y = -Math.PI / 2;
    tailGoldMesh.position.set(0, 1.15, aftZ + 0.1);
    this.aircraftGroup.add(tailGoldMesh);

    const hShape = new THREE.Shape();
    hShape.moveTo(0, 0);
    hShape.lineTo(5.0, 2.4);
    hShape.lineTo(5.0, 3.45);
    hShape.lineTo(0, 2.6);
    hShape.closePath();
    const hGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(hShape, {
        depth: 0.14,
        bevelEnabled: true,
        bevelThickness: 0.02,
        bevelSize: 0.02,
        bevelSegments: 2,
      }),
    );

    [-1, 1].forEach((side) => {
      const hStab = new THREE.Mesh(hGeo, matCrimson);
      hStab.rotation.x = Math.PI / 2;
      if (side === -1) hStab.scale.x = -1;
      hStab.position.set(side * 0.5, 0.42, aftZ + 1.9);
      hStab.castShadow = true;
      this.aircraftGroup.add(hStab);
    });

    const frameMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xcfcbc2, roughness: 0.4 }));
    const winBezelGeo = this.trackGeo(new THREE.CylinderGeometry(0.15, 0.15, 0.06, 16));
    const winGlassGeo = this.trackGeo(new THREE.CylinderGeometry(0.115, 0.115, 0.07, 16));
    const doorGeo = this.trackGeo(new THREE.BoxGeometry(0.05, 1.4, 0.78));

    [-1, 1].forEach((side) => {
      [noseZ + 0.75, aftZ - 0.65].forEach((dz) => {
        const door = new THREE.Mesh(doorGeo, frameMat);
        door.position.set(side * (FUSELAGE_RADIUS - 0.01), 0.22, dz);
        this.aircraftGroup.add(door);
      });

      for (let r = 1; r <= 16; r++) {
        const wz = computeRowZ(r);
        const bezel = new THREE.Mesh(winBezelGeo, frameMat);
        bezel.rotation.z = Math.PI / 2;
        bezel.scale.set(1.25, 1, 0.85);
        bezel.position.set(side * (FUSELAGE_RADIUS - 0.01), 0.46, wz);
        this.aircraftGroup.add(bezel);

        const glass = new THREE.Mesh(winGlassGeo, matDarkGlass);
        glass.rotation.z = Math.PI / 2;
        glass.scale.set(1.2, 1, 0.8);
        glass.position.set(side * (FUSELAGE_RADIUS + 0.005), 0.46, wz);
        this.aircraftGroup.add(glass);
      }
    });

    // 2. Wings, Sharklets & LEAP-1A Style Engines
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0);
    wingShape.lineTo(6.0, 0);
    wingShape.lineTo(15.0, 4.8);
    wingShape.lineTo(15.0, 6.3);
    wingShape.lineTo(1.2, 4.8);
    wingShape.closePath();
    const wingGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(wingShape, {
        depth: 0.28,
        bevelEnabled: true,
        bevelThickness: 0.05,
        bevelSize: 0.05,
        bevelSegments: 3,
      }),
    );

    const sharkShape = new THREE.Shape();
    sharkShape.moveTo(0, 0);
    sharkShape.lineTo(1.35, 0);
    sharkShape.quadraticCurveTo(1.75, 0.9, 1.85, 1.75);
    sharkShape.lineTo(1.05, 1.75);
    sharkShape.quadraticCurveTo(0.55, 0.85, 0, 0.1);
    sharkShape.closePath();
    const sharkGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(sharkShape, {
        depth: 0.09,
        bevelEnabled: true,
        bevelThickness: 0.02,
        bevelSize: 0.02,
        bevelSegments: 2,
      }),
    );

    const pylonGeo = this.trackGeo(new THREE.BoxGeometry(0.32, 0.95, 2.2));
    const nacelleGeo = this.trackGeo(new THREE.CylinderGeometry(0.96, 0.87, 3.35, 36, 1, true));
    const lipGeo = this.trackGeo(new THREE.TorusGeometry(0.92, 0.08, 16, 36));
    const goldBandGeo = this.trackGeo(new THREE.TorusGeometry(0.95, 0.028, 10, 36));
    const innerCowlGeo = this.trackGeo(new THREE.CylinderGeometry(0.88, 0.8, 2.5, 28, 1, true));
    const innerCowlMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1d1f24, side: THREE.BackSide, roughness: 0.65 }),
    );
    const nozzleGeo = this.trackGeo(new THREE.ConeGeometry(0.56, 1.15, 24));
    const spinnerGeo = this.trackGeo(new THREE.ConeGeometry(0.24, 0.56, 20));
    const bladeGeo = this.trackGeo(new THREE.BoxGeometry(0.11, 0.76, 0.03));
    const bladeMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.28, metalness: 0.85 }),
    );

    [-1, 1].forEach((side) => {
      const wingGroup = new THREE.Group();

      const wingMesh = new THREE.Mesh(wingGeo, matPearlWing);
      wingMesh.rotation.x = Math.PI / 2;
      if (side === -1) wingMesh.scale.x = -1;
      wingMesh.position.set(side * 1.72, -0.88, -1.2);
      wingMesh.rotation.z = side * -0.052;
      wingMesh.castShadow = true;
      wingMesh.receiveShadow = true;
      wingGroup.add(wingMesh);

      const sharklet = new THREE.Mesh(sharkGeo, matCrimson);
      sharklet.rotation.y = -Math.PI / 2;
      sharklet.rotation.x = side * 0.24;
      sharklet.position.set(side * 16.6, -0.08, 3.55);
      sharklet.castShadow = true;
      wingGroup.add(sharklet);

      const engineGroup = new THREE.Group();
      engineGroup.position.set(side * 6.05, -1.94, -0.55);

      const pylon = new THREE.Mesh(pylonGeo, matPearlWing);
      pylon.position.set(0, 0.62, 0.4);
      engineGroup.add(pylon);

      const nacelle = new THREE.Mesh(nacelleGeo, matCrimson);
      nacelle.rotation.x = Math.PI / 2;
      nacelle.castShadow = true;
      engineGroup.add(nacelle);

      const lip = new THREE.Mesh(lipGeo, matBrushedSilver);
      lip.position.z = -1.67;
      engineGroup.add(lip);

      const goldBand = new THREE.Mesh(goldBandGeo, matGold);
      goldBand.position.z = -1.2;
      engineGroup.add(goldBand);

      const innerCowl = new THREE.Mesh(innerCowlGeo, innerCowlMat);
      innerCowl.rotation.x = Math.PI / 2;
      innerCowl.position.z = -0.35;
      engineGroup.add(innerCowl);

      const nozzle = new THREE.Mesh(nozzleGeo, matBrushedSilver);
      nozzle.rotation.x = Math.PI / 2;
      nozzle.position.z = 2.02;
      engineGroup.add(nozzle);

      const fanGroup = new THREE.Group();
      fanGroup.position.z = -1.28;
      const spinner = new THREE.Mesh(spinnerGeo, matBrushedSilver);
      spinner.rotation.x = -Math.PI / 2;
      spinner.position.z = -0.18;
      fanGroup.add(spinner);

      for (let b = 0; b < 18; b++) {
        const blade = new THREE.Mesh(bladeGeo, bladeMat);
        const angle = (b / 18) * Math.PI * 2;
        blade.position.set(Math.cos(angle) * 0.47, Math.sin(angle) * 0.47, 0);
        blade.rotation.z = angle + Math.PI / 2;
        blade.rotation.y = 0.4;
        fanGroup.add(blade);
      }
      engineGroup.add(fanGroup);
      this.engineFans.push(fanGroup);

      wingGroup.add(engineGroup);
      this.aircraftGroup.add(wingGroup);
    });

    // 3. Cabin Interior: Floor, Aisle Path Lighting, Sidewalls, Galleys, Lavatories, Crew & Seats
    const floor = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(4.14, 0.14, 31.8)),
      matCabinFloor,
    );
    floor.position.set(0, -0.34, FUSELAGE_CENTER_Z);
    floor.receiveShadow = true;
    this.cabinInteriorGroup.add(floor);

    const aisle = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.84, 0.02, 31.2)),
      matAisleCarpet,
    );
    aisle.position.set(0, -0.26, FUSELAGE_CENTER_Z);
    aisle.receiveShadow = true;
    this.cabinInteriorGroup.add(aisle);

    // Subtle warm LED floor-path aisle guide strips
    const floorStripMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: 0xf7e6b7 }),
    );
    const floorStripGeo = this.trackGeo(new THREE.BoxGeometry(0.025, 0.015, 30.2));
    [-0.43, 0.43].forEach((sx) => {
      const strip = new THREE.Mesh(floorStripGeo, floorStripMat);
      strip.position.set(sx, -0.245, FUSELAGE_CENTER_Z);
      this.cabinInteriorGroup.add(strip);
    });

    // Sidewalls + upper stowage bin ledges + interior oval window cutouts
    const wallGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.84, 31.6));
    const binLedgeGeo = this.trackGeo(new THREE.BoxGeometry(0.28, 0.12, 30.8));
    const innerWindowMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xdbe7f0, roughness: 0.25, metalness: 0.1 }),
    );
    const innerWinFrameGeo = this.trackGeo(new THREE.BoxGeometry(0.03, 0.28, 0.22));
    const innerWinGlassGeo = this.trackGeo(new THREE.BoxGeometry(0.035, 0.22, 0.16));

    [-1, 1].forEach((side) => {
      const wall = new THREE.Mesh(wallGeo, matCabinWall);
      wall.position.set(side * 2.1, 0.14, FUSELAGE_CENTER_Z);
      this.cabinInteriorGroup.add(wall);

      const binLedge = new THREE.Mesh(binLedgeGeo, matCabinWall);
      binLedge.position.set(side * 1.98, 0.56, FUSELAGE_CENTER_Z);
      this.cabinInteriorGroup.add(binLedge);

      for (let r = 1; r <= 16; r++) {
        const wz = computeRowZ(r);
        const wFrame = new THREE.Mesh(innerWinFrameGeo, frameMat);
        wFrame.position.set(side * 2.055, 0.34, wz);
        this.cabinInteriorGroup.add(wFrame);

        const wGlass = new THREE.Mesh(innerWinGlassGeo, innerWindowMat);
        wGlass.position.set(side * 2.05, 0.34, wz);
        this.cabinInteriorGroup.add(wGlass);
      }
    });

    // Forward & Business/Economy Cabin Dividers with gold trim
    const dividerPanelGeo = this.trackGeo(new THREE.BoxGeometry(1.52, 0.98, 0.08));
    const dividerTrimGeo = this.trackGeo(new THREE.BoxGeometry(1.52, 0.04, 0.1));
    [-13.45, -5.0].forEach((dz) => {
      [-1, 1].forEach((side) => {
        const panel = new THREE.Mesh(dividerPanelGeo, matCabinWall);
        panel.position.set(side * 1.24, 0.22, dz);
        this.cabinInteriorGroup.add(panel);

        const trim = new THREE.Mesh(dividerTrimGeo, matGold);
        trim.position.set(side * 1.24, 0.72, dz);
        this.cabinInteriorGroup.add(trim);
      });
    });

    // Forward Galley & Welcome Counter (near nose boarding door)
    const fwdCounter = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.36, 0.76, 0.62)),
      matGalleyCounter,
    );
    fwdCounter.position.set(-1.32, 0.11, -14.15);
    this.cabinInteriorGroup.add(fwdCounter);

    const fwdGalleyUnit = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.36, 0.96, 0.58)),
      matGalleyDoor,
    );
    fwdGalleyUnit.position.set(1.32, 0.21, -14.18);
    this.cabinInteriorGroup.add(fwdGalleyUnit);

    const fwdCounterTop = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.38, 0.04, 0.64)),
      matCrimson,
    );
    fwdCounterTop.position.set(-1.32, 0.5, -14.15);
    this.cabinInteriorGroup.add(fwdCounterTop);

    // Aft Lavatory Cubicles & Rear Galley (behind row 16)
    [-1, 1].forEach((side) => {
      const lavBox = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(1.32, 1.02, 0.92)),
        matCabinWall,
      );
      lavBox.position.set(side * 1.36, 0.24, 16.85);
      this.cabinInteriorGroup.add(lavBox);

      const lavDoor = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.68, 0.94, 0.04)),
        matGalleyDoor,
      );
      lavDoor.position.set(side * 1.26, 0.22, 16.38);
      this.cabinInteriorGroup.add(lavDoor);

      const lavGoldTrim = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(1.32, 0.04, 0.94)),
        matGold,
      );
      lavGoldTrim.position.set(side * 1.36, 0.76, 16.85);
      this.cabinInteriorGroup.add(lavGoldTrim);
    });

    // Illuminated EXIT markers at Forward Doors, Overwing Exits (Row 10), and Aft Doors
    const exitTex = this.createTextTexture('EXIT', {
      width: 128,
      height: 48,
      color: '#FFFFFF',
      font: '700 28px "Plus Jakarta Sans", sans-serif',
    });
    const exitSignMat = this.trackMat(
      new THREE.MeshBasicMaterial({ map: exitTex, color: 0xffffff }),
    );
    const exitBackingMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x0b6b4d }));
    const exitBackGeo = this.trackGeo(new THREE.BoxGeometry(0.05, 0.14, 0.34));
    const exitFaceGeo = this.trackGeo(new THREE.PlaneGeometry(0.3, 0.12));

    [-1, 1].forEach((side) => {
      [-14.1, computeRowZ(10), 17.0].forEach((ez) => {
        const backing = new THREE.Mesh(exitBackGeo, exitBackingMat);
        backing.position.set(side * 2.02, 0.65, ez);
        this.cabinInteriorGroup.add(backing);

        const face = new THREE.Mesh(exitFaceGeo, exitSignMat);
        face.rotation.y = side === 1 ? -Math.PI / 2 : Math.PI / 2;
        face.position.set(side * 1.99, 0.65, ez);
        this.cabinInteriorGroup.add(face);
      });
    });

    // Flight Attendant / Cabin Crew Figures & In-Flight Service Trolley
    const matSkin = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xc98f6b, roughness: 0.65 }));
    const matHair = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x1b1716, roughness: 0.5 }));
    const matShoes = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x241d1c, roughness: 0.4 }));

    // Attendant 1: Welcoming passengers near the forward Business galley
    const fwdAttendant = this.buildFlightAttendantFigure(
      matCrimson,
      matGold,
      matSkin,
      matHair,
      matShoes,
    );
    fwdAttendant.position.set(-0.24, -0.25, -13.15);
    fwdAttendant.rotation.y = Math.PI * 0.85; // Facing cabin aft/center
    this.cabinInteriorGroup.add(fwdAttendant);

    // Service Trolley + Attendant 2 in the mid-aft Economy aisle
    const trolley = this.buildServiceTrolley(matBrushedSilver, matCrimson, matGold, matDarkTrim);
    trolley.position.set(0, -0.25, 10.2);
    this.cabinInteriorGroup.add(trolley);

    const aftAttendant = this.buildFlightAttendantFigure(
      matCrimson,
      matGold,
      matSkin,
      matHair,
      matShoes,
    );
    aftAttendant.position.set(0.02, -0.25, 10.88);
    aftAttendant.rotation.y = 0; // Facing forward (-Z) pushing trolley
    this.cabinInteriorGroup.add(aftAttendant);

    // Row Numbers on aisle carpet
    const rowPlaneGeo = this.trackGeo(new THREE.PlaneGeometry(0.36, 0.36));
    for (let r = 1; r <= 16; r++) {
      const tex = this.createTextTexture(String(r), {
        width: 64,
        height: 64,
        color: '#FDF9F2',
        font: '600 32px "IBM Plex Mono", monospace',
      });
      const mat = this.trackMat(new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
      const mesh = new THREE.Mesh(rowPlaneGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(0, -0.235, computeRowZ(r));
      this.cabinInteriorGroup.add(mesh);
    }

    // Seats (spaced cleanly for effortless selection)
    const headrestOccupiedMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xccc7be, roughness: 0.75 }),
    );
    const headrestOpenMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf5efe6, roughness: 0.75 }),
    );
    const armBizMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xc59b27, roughness: 0.45, metalness: 0.45 }),
    );
    const armEcoMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x453c38, roughness: 0.45, metalness: 0.1 }),
    );
    const trayTableMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xe8e2d7, roughness: 0.65 }),
    );
    const ifeScreenMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x161c24, roughness: 0.18, metalness: 0.3 }),
    );
    const outlineMat = this.trackMat(new THREE.LineBasicMaterial({ color: 0x9e1b32, linewidth: 2 }));

    const bizCushionGeo = this.trackGeo(new THREE.BoxGeometry(0.5, 0.16, 0.56));
    const bizBackGeo = this.trackGeo(new THREE.BoxGeometry(0.5, 0.68, 0.11));
    const bizHeadGeo = this.trackGeo(new THREE.BoxGeometry(0.5 * 0.76, 0.15, 0.125));
    const bizArmGeo = this.trackGeo(new THREE.BoxGeometry(0.06, 0.22, 0.56 * 0.86));
    const bizTrayGeo = this.trackGeo(new THREE.BoxGeometry(0.36, 0.22, 0.02));
    const bizIfeGeo = this.trackGeo(new THREE.BoxGeometry(0.3, 0.18, 0.02));
    const bizLetterGeo = this.trackGeo(new THREE.PlaneGeometry(0.5 * 0.85, 0.56 * 0.45));
    const bizOutlineEdges = this.trackGeo(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(0.5 + 0.12, 0.16 + 0.08, 0.56 + 0.12)),
    );

    const ecoCushionGeo = this.trackGeo(new THREE.BoxGeometry(0.36, 0.13, 0.44));
    const ecoBackGeo = this.trackGeo(new THREE.BoxGeometry(0.36, 0.56, 0.1));
    const ecoHeadGeo = this.trackGeo(new THREE.BoxGeometry(0.36 * 0.76, 0.15, 0.115));
    const ecoArmGeo = this.trackGeo(new THREE.BoxGeometry(0.032, 0.15, 0.44 * 0.86));
    const ecoTrayGeo = this.trackGeo(new THREE.BoxGeometry(0.28, 0.19, 0.018));
    const ecoIfeGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 0.13, 0.018));
    const ecoLetterGeo = this.trackGeo(new THREE.PlaneGeometry(0.36 * 0.85, 0.44 * 0.45));
    const ecoOutlineEdges = this.trackGeo(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(0.36 + 0.11, 0.13 + 0.08, 0.44 + 0.11)),
    );

    const xTex = this.createTextTexture('✕', {
      width: 64,
      height: 64,
      color: '#5E5A54',
      font: '700 38px sans-serif',
    });
    const xGeo = this.trackGeo(new THREE.PlaneGeometry(0.2, 0.2));
    const xMat = this.trackMat(new THREE.MeshBasicMaterial({ map: xTex, transparent: true }));

    SEAT_DATA.forEach((seat) => {
      const isBiz = seat.cabin === 'Business';
      const seatGroup = new THREE.Group();
      seatGroup.position.set(seat.x, -0.24, seat.z);

      const cw = isBiz ? 0.5 : 0.36;
      const cd = isBiz ? 0.56 : 0.44;
      const ch = isBiz ? 0.16 : 0.13;
      const bh = isBiz ? 0.68 : 0.56;

      const baseColor = seat.occupied ? 0xaba59b : isBiz ? 0x7a1626 : 0x6e1423;
      const cushionMat = this.trackMat(new THREE.MeshStandardMaterial({ color: baseColor, roughness: 0.6 }));
      const backMat = this.trackMat(new THREE.MeshStandardMaterial({ color: baseColor, roughness: 0.6 }));

      const cushion = new THREE.Mesh(isBiz ? bizCushionGeo : ecoCushionGeo, cushionMat);
      cushion.position.set(0, ch / 2 + 0.04, 0);
      cushion.castShadow = true;
      cushion.userData.seatId = seat.id;
      seatGroup.add(cushion);
      this.seatMeshes.push(cushion);

      const back = new THREE.Mesh(isBiz ? bizBackGeo : ecoBackGeo, backMat);
      back.position.set(0, ch + bh / 2 - 0.02, cd / 2 - 0.05);
      back.rotation.x = 0.14;
      back.castShadow = true;
      back.userData.seatId = seat.id;
      seatGroup.add(back);
      this.seatMeshes.push(back);

      const headrest = new THREE.Mesh(
        isBiz ? bizHeadGeo : ecoHeadGeo,
        seat.occupied ? headrestOccupiedMat : headrestOpenMat,
      );
      headrest.position.set(0, ch + bh - 0.09, cd / 2 - 0.01);
      headrest.rotation.x = 0.14;
      headrest.userData.seatId = seat.id;
      seatGroup.add(headrest);
      this.seatMeshes.push(headrest);

      // Folded seatback tray table & IFE screen on rear of backrest
      const tray = new THREE.Mesh(isBiz ? bizTrayGeo : ecoTrayGeo, trayTableMat);
      tray.position.set(0, ch + bh * 0.32, cd / 2 + 0.012);
      tray.rotation.x = 0.14;
      seatGroup.add(tray);

      const ife = new THREE.Mesh(isBiz ? bizIfeGeo : ecoIfeGeo, ifeScreenMat);
      ife.position.set(0, ch + bh * 0.68, cd / 2 + 0.028);
      ife.rotation.x = 0.14;
      seatGroup.add(ife);

      const armW = isBiz ? 0.06 : 0.032;
      const armGeo = isBiz ? bizArmGeo : ecoArmGeo;
      const armMat = isBiz ? armBizMat : armEcoMat;
      [-1, 1].forEach((side) => {
        const arm = new THREE.Mesh(armGeo, armMat);
        arm.position.set(side * (cw / 2 + armW / 2 - 0.005), ch + 0.07, 0.02);
        seatGroup.add(arm);
      });

      const letterTex = this.createTextTexture(seat.id, {
        width: 128,
        height: 64,
        color: seat.occupied ? '#5E5A54' : '#FDF9F2',
        font: '600 34px "IBM Plex Mono", monospace',
      });
      const letterMat = this.trackMat(new THREE.MeshBasicMaterial({ map: letterTex, transparent: true }));
      const letterPlane = new THREE.Mesh(isBiz ? bizLetterGeo : ecoLetterGeo, letterMat);
      letterPlane.rotation.x = -Math.PI / 2;
      letterPlane.position.set(0, ch + 0.045, -0.02);
      seatGroup.add(letterPlane);

      if (seat.occupied) {
        const xMesh = new THREE.Mesh(xGeo, xMat);
        xMesh.rotation.x = -Math.PI / 2;
        xMesh.position.set(0, ch + bh + 0.01, cd / 2 - 0.02);
        seatGroup.add(xMesh);
      }

      const outlineMesh = new THREE.LineSegments(
        isBiz ? bizOutlineEdges : ecoOutlineEdges,
        outlineMat,
      );
      outlineMesh.position.set(0, ch / 2 + 0.05, 0);
      outlineMesh.visible = false;
      seatGroup.add(outlineMesh);

      this.cabinInteriorGroup.add(seatGroup);
      this.seatObjects[seat.id] = { cushionMat, backMat, outlineMesh, baseColor };
    });
  }

  private getFittedExteriorCamPos(): THREE.Vector3 {
    const aspect = this.container.clientWidth / Math.max(1, this.container.clientHeight);
    const baseDir = new THREE.Vector3(0.76, 0.38, -0.78).normalize();
    const dist = aspect < 0.85 ? 68 : aspect < 1.2 ? 52 : 45;
    return AIRCRAFT_TARGET.clone().addScaledVector(baseDir, dist);
  }

  private animateCameraTo(targetPos: THREE.Vector3, targetLookAt: THREE.Vector3, durationMs = 850): void {
    if (this.prefersReducedMotion) {
      this.camera.position.copy(targetPos);
      this.controls.target.copy(targetLookAt);
      this.controls.update();
      this.cameraAnim = null;
      return;
    }
    this.cameraAnim = {
      startTime: performance.now(),
      duration: durationMs,
      fromPos: this.camera.position.clone(),
      toPos: targetPos.clone(),
      fromTarget: this.controls.target.clone(),
      toTarget: targetLookAt.clone(),
    };
  }

  public enterCabinMode(cabin: CabinClass = 'Economy'): void {
    this.mode = 'cabin';
    this.targetRoofOpacity = 0;

    if (cabin === 'Business') {
      this.animateCameraTo(new THREE.Vector3(0, 13.5, -4.8), new THREE.Vector3(0, 0, -9.2), 900);
    } else {
      this.animateCameraTo(new THREE.Vector3(0, 19.5, 9.2), new THREE.Vector3(0, 0, 4.5), 900);
    }
  }

  public exitToExteriorMode(): void {
    this.mode = 'exterior';
    this.targetRoofOpacity = 1;
    this.upperFuselageGroup.visible = true;
    this.callbacks.onSeatHover(null);
    this.animateCameraTo(this.getFittedExteriorCamPos(), AIRCRAFT_TARGET, 900);
  }

  public zoomCamera(factor: number): void {
    _tempDir.subVectors(this.camera.position, this.controls.target);
    _tempDir.setLength(THREE.MathUtils.clamp(_tempDir.length() * factor, 6.5, 76));
    _tempVec.addVectors(this.controls.target, _tempDir);
    this.animateCameraTo(_tempVec, this.controls.target, 320);
  }

  public setSelectedSeatId(seatId: string | null): void {
    this.selectedSeatId = seatId;
    this.updateSeatVisuals();
  }

  public focusSeat(seatId: string): void {
    const seat = SEAT_BY_ID[seatId];
    if (!seat) return;
    const isMobile = window.innerWidth < 1024;
    this.animateCameraTo(
      new THREE.Vector3(seat.x * 0.3, isMobile ? 11.8 : 9.8, seat.z + (isMobile ? 2.9 : 1.8)),
      new THREE.Vector3(0, 0, seat.z + (isMobile ? 1.4 : 0)),
      550,
    );
  }

  private updateSeatVisuals(): void {
    for (let i = 0; i < SEAT_DATA.length; i++) {
      const seat = SEAT_DATA[i];
      const obj = this.seatObjects[seat.id];
      if (!obj) continue;
      const isSelected = this.selectedSeatId === seat.id;
      const isHovered = this.hoveredSeatId === seat.id && !seat.occupied;

      if (isSelected) {
        obj.cushionMat.color.setHex(0x9e1b32);
        obj.backMat.color.setHex(0x9e1b32);
        obj.outlineMesh.visible = true;
      } else if (isHovered) {
        obj.cushionMat.color.setHex(0xb02a3e);
        obj.backMat.color.setHex(0xb02a3e);
        obj.outlineMesh.visible = false;
      } else {
        obj.cushionMat.color.setHex(obj.baseColor);
        obj.backMat.color.setHex(obj.baseColor);
        obj.outlineMesh.visible = false;
      }
    }
  }

  private pickSeat(clientX: number, clientY: number): string | null {
    if (this.mode !== 'cabin') return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.seatMeshes, false);
    if (hits.length > 0) {
      const seatId = hits[0].object.userData.seatId as string | undefined;
      return seatId ?? null;
    }
    return null;
  }

  private handleControlsStart = (): void => {
    this.cameraAnim = null;
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.mode !== 'cabin' || e.pointerType === 'touch') {
      if (this.hoveredSeatId !== null) {
        this.hoveredSeatId = null;
        this.updateSeatVisuals();
      }
      this.callbacks.onSeatHover(null);
      return;
    }

    const now = performance.now();
    if (now - this.lastHoverRaycast < 24) {
      if (this.hoveredSeatId) {
        const seat = SEAT_BY_ID[this.hoveredSeatId];
        if (seat) {
          this.callbacks.onSeatHover({
            seatId: seat.id,
            label: seat.occupied ? `${seat.id} · Occupied` : `${seat.id} · ${seat.position}`,
            x: e.clientX + 14,
            y: e.clientY - 12,
          });
        }
      }
      return;
    }
    this.lastHoverRaycast = now;

    const hitId = this.pickSeat(e.clientX, e.clientY);
    if (hitId) {
      const seat = SEAT_BY_ID[hitId];
      if (this.hoveredSeatId !== hitId) {
        this.hoveredSeatId = hitId;
        this.updateSeatVisuals();
      }
      this.renderer.domElement.style.cursor = seat.occupied ? 'not-allowed' : 'pointer';
      this.callbacks.onSeatHover({
        seatId: seat.id,
        label: seat.occupied ? `${seat.id} · Occupied` : `${seat.id} · ${seat.position}`,
        x: e.clientX + 14,
        y: e.clientY - 12,
      });
    } else {
      if (this.hoveredSeatId !== null) {
        this.hoveredSeatId = null;
        this.updateSeatVisuals();
      }
      this.renderer.domElement.style.cursor = 'grab';
      this.callbacks.onSeatHover(null);
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (!this.pointerDownPos) return;
    const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    this.pointerDownPos = null;
    if (dist <= 6 && this.mode === 'cabin') {
      const hitId = this.pickSeat(e.clientX, e.clientY);
      if (hitId) {
        const seat = SEAT_BY_ID[hitId];
        if (seat && !seat.occupied) {
          this.callbacks.onSeatSelect(hitId);
        }
      }
    }
  };

  private handlePointerLeave = (): void => {
    this.callbacks.onSeatHover(null);
    if (this.hoveredSeatId !== null) {
      this.hoveredSeatId = null;
      this.updateSeatVisuals();
    }
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
  };

  private handleContextRestored = (): void => {
    this.contextLost = false;
    this.tick();
  };

  private handleResize = (): void => {
    if (this.disposed) return;
    const w = this.container.clientWidth;
    const h = Math.max(1, this.container.clientHeight);
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    if (this.mode === 'exterior' && !this.cameraAnim) {
      this.camera.position.copy(this.getFittedExteriorCamPos());
    }
  };

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointermove', this.handlePointerMove);
    dom.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('pointerleave', this.handlePointerLeave);
    dom.addEventListener('webglcontextlost', this.handleContextLost);
    dom.addEventListener('webglcontextrestored', this.handleContextRestored);
    window.addEventListener('resize', this.handleResize);
  }

  private unbindEvents(): void {
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointermove', this.handlePointerMove);
    dom.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('pointerleave', this.handlePointerLeave);
    dom.removeEventListener('webglcontextlost', this.handleContextLost);
    dom.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.controls.removeEventListener('start', this.handleControlsStart);
    window.removeEventListener('resize', this.handleResize);
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl.fenceSync) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (): void => {
    if (this.disposed || this.contextLost) return;

    const now = performance.now();
    const delta = Math.min(0.1, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;

    if (!this.prefersReducedMotion) {
      const fanDelta = delta * 2.7;
      for (let i = 0; i < this.engineFans.length; i++) {
        this.engineFans[i].rotation.z += fanDelta;
      }
    }

    if (Math.abs(this.roofOpacity - this.targetRoofOpacity) > 0.01) {
      const lerpAlpha = this.prefersReducedMotion ? 1 : 1 - Math.exp(-6.5 * delta);
      this.roofOpacity += (this.targetRoofOpacity - this.roofOpacity) * lerpAlpha;
      this.matUpperFuselage.opacity = this.roofOpacity;
      this.matDarkGlassUpper.opacity = this.roofOpacity;
      this.matWordmarkStarboard.opacity = this.roofOpacity;
      this.matWordmarkPort.opacity = this.roofOpacity;
      this.upperFuselageGroup.visible = this.roofOpacity > 0.03;
    } else {
      this.roofOpacity = this.targetRoofOpacity;
      this.matUpperFuselage.opacity = this.roofOpacity;
      this.matDarkGlassUpper.opacity = this.roofOpacity;
      this.matWordmarkStarboard.opacity = this.roofOpacity;
      this.matWordmarkPort.opacity = this.roofOpacity;
      this.upperFuselageGroup.visible = this.roofOpacity > 0.03;
    }

    if (this.cameraAnim) {
      const rawT = Math.min(1, (now - this.cameraAnim.startTime) / this.cameraAnim.duration);
      const t = easeInOutCubic(rawT);
      this.camera.position.lerpVectors(this.cameraAnim.fromPos, this.cameraAnim.toPos, t);
      this.controls.target.lerpVectors(this.cameraAnim.fromTarget, this.cameraAnim.toTarget, t);
      if (rawT >= 1) this.cameraAnim = null;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.unbindEvents();
    this.controls.dispose();

    this.disposableGeometries.forEach((g) => g.dispose());
    this.disposableMaterials.forEach((m) => m.dispose());
    this.disposableTextures.forEach((t) => t.dispose());
    this.renderer.dispose();
  }
}

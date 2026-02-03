
import React, { useEffect, useRef, useState, useMemo } from 'react';
import { createRoot } from 'react-dom/client';

// ==========================================
// TYPES & DATA STRUCTURES (Ported from C#)
// ==========================================

type Vector3 = { x: number; y: number; z: number };

type Bounds = {
  min: Vector3;
  max: Vector3;
};

type DistrictData = {
  id: string;
  name: string;
  color: string;
  bounds: Bounds;
};

type BuildingType = 'skyscraper' | 'residential' | 'fuel_station' | 'commercial';

type BuildingData = {
  id: string;
  type: BuildingType;
  position: Vector3;
  rotation: number;
  width: number;
  depth: number;
  color: string;
};

type RoadNode = { x: number; z: number };
type AiVehicle = {
  id: string;
  position: Vector3;
  rotation: number;
  speed: number;
  currentWayPointIndex: number;
  color: string;
};

// ==========================================
// CONSTANTS & CONFIG
// ==========================================

const WORLD_SIZE = 10000;
const STREAMING_RADIUS = 2500; // Matches C# StreamingManager
const PLAYER_SPEED = 800;
const ROTATION_SPEED = 3;
const FUEL_CONSUMPTION_RATE = 2.5;
const TILE_SIZE = 1000;
const GRAVITY = 2000;
const JUMP_FORCE = 800;

// Colors
const COLORS = {
  background: '#1a1a1a',
  road: '#2c2c2c',
  roadLine: '#444',
  player: '#00ffcc',
  fuelStation: '#ff3366',
  residential: '#4a90e2',
  commercial: '#f5a623',
  skyscraper: '#50e3c2',
  text: '#ffffff',
  uiBg: 'rgba(0, 0, 0, 0.85)',
};

// ==========================================
// PROCEDURAL GENERATION (Replaces MapDataLoader)
// ==========================================

const generateWorld = () => {
  const districts: DistrictData[] = [];
  const buildings: BuildingData[] = [];
  const roads: RoadNode[] = [];
  const aiVehicles: AiVehicle[] = [];
  
  const districtCount = 5;
  const districtSize = WORLD_SIZE / 2;

  // Generate Districts
  for (let i = 0; i < districtCount; i++) {
    const cx = (Math.random() - 0.5) * WORLD_SIZE;
    const cz = (Math.random() - 0.5) * WORLD_SIZE;
    
    districts.push({
      id: `district_${i}`,
      name: `District ${String.fromCharCode(65 + i)}`,
      color: `hsl(${Math.random() * 360}, 30%, 15%)`, // Darker terrain
      bounds: {
        min: { x: cx - districtSize / 2, y: 0, z: cz - districtSize / 2 },
        max: { x: cx + districtSize / 2, y: 0, z: cz + districtSize / 2 },
      }
    });
  }

  // Generate Roads (Circular Highway)
  const roadRadius = WORLD_SIZE * 0.35;
  const roadPoints = 40;
  for (let i = 0; i < roadPoints; i++) {
    const angle = (i / roadPoints) * Math.PI * 2;
    roads.push({
      x: Math.cos(angle) * roadRadius,
      z: Math.sin(angle) * roadRadius
    });
  }

  // Generate AI Vehicles
  const aiCount = 10;
  for (let i = 0; i < aiCount; i++) {
    const startIndex = Math.floor(Math.random() * roads.length);
    const startNode = roads[startIndex];
    aiVehicles.push({
      id: `ai_${i}`,
      position: { x: startNode.x, y: 0, z: startNode.z },
      rotation: 0,
      speed: 400 + Math.random() * 200,
      currentWayPointIndex: (startIndex + 1) % roads.length,
      color: `hsl(${Math.random() * 360}, 70%, 50%)`
    });
  }

  // Generate Buildings (incl. Fuel Stations)
  const buildingCount = 642; // Matches C# BuildingSpawner comment
  
  for (let i = 0; i < buildingCount; i++) {
    const isFuelStation = i < 36; // Matches C# (36 fuel stations)
    const type: BuildingType = isFuelStation 
      ? 'fuel_station' 
      : Math.random() > 0.8 ? 'skyscraper' : 'residential';

    // Random position within world bounds, avoid road center slightly
    let pos = { x: 0, y: 0, z: 0 };
    let valid = false;
    let attempts = 0;
    while (!valid && attempts < 5) {
      pos = {
        x: (Math.random() - 0.5) * WORLD_SIZE * 0.9,
        y: 0,
        z: (Math.random() - 0.5) * WORLD_SIZE * 0.9,
      };
      
      // Simple check to see if too close to road ring (donut hole check)
      const distFromCenter = Math.sqrt(pos.x*pos.x + pos.z*pos.z);
      if (Math.abs(distFromCenter - roadRadius) > 150) {
        valid = true;
      }
      attempts++;
    }

    buildings.push({
      id: `bld_${i}`,
      type,
      position: pos,
      rotation: Math.random() * Math.PI * 2,
      width: isFuelStation ? 60 : 40 + Math.random() * 40,
      depth: isFuelStation ? 40 : 40 + Math.random() * 40,
      color: isFuelStation ? COLORS.fuelStation : (type === 'skyscraper' ? COLORS.skyscraper : COLORS.residential)
    });
  }

  return { districts, buildings, roads, aiVehicles };
};

// ==========================================
// MAIN COMPONENT
// ==========================================

const App = () => {
  // Game State
  const [fuel, setFuel] = useState(100);
  const [cash, setCash] = useState(500);
  const [nearbyBuilding, setNearbyBuilding] = useState<BuildingData | null>(null);
  const [showFuelUI, setShowFuelUI] = useState(false);
  const [notification, setNotification] = useState<string | null>(null);

  // Refs for Game Loop
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef({
    pos: { x: 0, y: 0, z: 0 },
    velocity: 0,
    verticalVelocity: 0,
    rotation: 0,
    isJumping: false
  });
  const inputRef = useRef({ w: false, a: false, s: false, d: false, space: false });
  const worldDataRef = useRef<{ 
    districts: DistrictData[]; 
    buildings: BuildingData[];
    roads: RoadNode[];
    aiVehicles: AiVehicle[];
  }>({ districts: [], buildings: [], roads: [], aiVehicles: [] });
  const requestRef = useRef<number>();

  // ==========================================
  // INITIALIZATION
  // ==========================================

  useEffect(() => {
    // Generate World Data
    worldDataRef.current = generateWorld();

    // Input Listeners
    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === 'w' || key === 'arrowup') inputRef.current.w = true;
      if (key === 'a' || key === 'arrowleft') inputRef.current.a = true;
      if (key === 's' || key === 'arrowdown') inputRef.current.s = true;
      if (key === 'd' || key === 'arrowright') inputRef.current.d = true;
      if (key === ' ') inputRef.current.space = true;
      
      if (key === 'e' && nearbyBuilding) {
        if (nearbyBuilding.type === 'fuel_station') {
            setShowFuelUI(true);
        } else {
            showNotification(`Entered ${nearbyBuilding.type}`);
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === 'w' || key === 'arrowup') inputRef.current.w = false;
      if (key === 'a' || key === 'arrowleft') inputRef.current.a = false;
      if (key === 's' || key === 'arrowdown') inputRef.current.s = false;
      if (key === 'd' || key === 'arrowright') inputRef.current.d = false;
      if (key === ' ') inputRef.current.space = false;
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    requestRef.current = requestAnimationFrame(gameLoop);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, [nearbyBuilding]); // Dependency on nearbyBuilding for 'E' key check closure

  // ==========================================
  // GAME LOOP
  // ==========================================

  const gameLoop = (time: number) => {
    const dt = 0.016; // Fixed timestep approx
    updatePlayerPhysics(dt);
    updateAiPhysics(dt);
    checkInteractions();
    render();
    requestRef.current = requestAnimationFrame(gameLoop);
  };

  const updatePlayerPhysics = (dt: number) => {
    if (showFuelUI) return; 

    const player = playerRef.current;
    const input = inputRef.current;

    // Jumping
    if (input.space && player.pos.y <= 0) {
      player.verticalVelocity = JUMP_FORCE;
      player.isJumping = true;
    }

    // Gravity
    if (player.pos.y > 0 || player.verticalVelocity > 0) {
      player.pos.y += player.verticalVelocity * dt;
      player.verticalVelocity -= GRAVITY * dt;
      if (player.pos.y < 0) {
        player.pos.y = 0;
        player.verticalVelocity = 0;
        player.isJumping = false;
      }
    }

    // Ground Movement (allowed while jumping in arcade physics)
    // Rotation
    if (input.a) player.rotation -= ROTATION_SPEED * dt;
    if (input.d) player.rotation += ROTATION_SPEED * dt;

    // Acceleration
    const isMoving = input.w || input.s;
    if (input.w && fuel > 0) player.velocity += PLAYER_SPEED * dt;
    else if (input.s && fuel > 0) player.velocity -= PLAYER_SPEED * dt;
    else player.velocity *= 0.95; // Friction

    // Max speed / Drag
    player.velocity = Math.max(Math.min(player.velocity, 800), -300);
    player.velocity *= 0.98;

    // Update Position
    player.pos.x += Math.sin(player.rotation) * player.velocity * dt;
    player.pos.z += Math.cos(player.rotation) * player.velocity * dt;

    // Fuel Consumption
    if (isMoving && Math.abs(player.velocity) > 10 && player.pos.y <= 0) {
      setFuel(prev => Math.max(0, prev - FUEL_CONSUMPTION_RATE * dt));
    }
  };

  const updateAiPhysics = (dt: number) => {
    const roads = worldDataRef.current.roads;
    if (roads.length === 0) return;

    worldDataRef.current.aiVehicles.forEach(ai => {
      const targetNode = roads[ai.currentWayPointIndex];
      const dx = targetNode.x - ai.position.x;
      const dz = targetNode.z - ai.position.z;
      const distSq = dx*dx + dz*dz;

      // Move towards target
      const angleToTarget = Math.atan2(dx, dz); // In this coord system, atan2(x, z) gives angle from +Z axis? 
      // Actually standard math is atan2(y, x). Here we map Z to Y.
      // Let's use vector math.
      
      // Simple easing rotation
      // Determine desired angle
      // Note: Math.atan2(x, z) is 0 at (0, 1) if using sin/cos swap, let's just use raw vector normalization
      const dist = Math.sqrt(distSq);
      if (dist < 100) {
        // Reached waypoint, next one
        ai.currentWayPointIndex = (ai.currentWayPointIndex + 1) % roads.length;
      } else {
        // Move forward
        const dirX = dx / dist;
        const dirZ = dz / dist;
        
        ai.position.x += dirX * ai.speed * dt;
        ai.position.z += dirZ * ai.speed * dt;
        
        // Visual rotation
        ai.rotation = Math.atan2(dirX, dirZ);
      }
    });
  };

  const checkInteractions = () => {
    const playerPos = playerRef.current.pos;
    let foundStation: BuildingData | null = null;
    let minDist = Infinity;

    // Find nearest building
    for (const b of worldDataRef.current.buildings) {
      const dx = b.position.x - playerPos.x;
      const dz = b.position.z - playerPos.z;
      const distSq = dx*dx + dz*dz;

      // Interaction radius approx 150 units
      if (distSq < 150 * 150) {
        if (distSq < minDist) {
          minDist = distSq;
          foundStation = b;
        }
      }
    }

    if (foundStation !== nearbyBuilding) {
      setNearbyBuilding(foundStation);
    }
  };

  const render = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const player = playerRef.current;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;

    // Clear
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Camera Transform
    ctx.save();
    ctx.translate(cx, cy);
    ctx.translate(-player.pos.x, -player.pos.z);

    const renderBounds = {
      minX: player.pos.x - STREAMING_RADIUS,
      maxX: player.pos.x + STREAMING_RADIUS,
      minZ: player.pos.z - STREAMING_RADIUS,
      maxZ: player.pos.z + STREAMING_RADIUS
    };

    // 1. Draw Districts (Terrain)
    worldDataRef.current.districts.forEach(d => {
      if (d.bounds.max.x < renderBounds.minX || d.bounds.min.x > renderBounds.maxX ||
          d.bounds.max.z < renderBounds.minZ || d.bounds.min.z > renderBounds.maxZ) return;

      ctx.fillStyle = d.color;
      ctx.fillRect(
        d.bounds.min.x, 
        d.bounds.min.z, 
        d.bounds.max.x - d.bounds.min.x, 
        d.bounds.max.z - d.bounds.min.z
      );
    });

    // 2. Draw Roads
    const roads = worldDataRef.current.roads;
    if (roads.length > 1) {
      ctx.beginPath();
      ctx.strokeStyle = COLORS.road;
      ctx.lineWidth = 120;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.moveTo(roads[0].x, roads[0].z);
      for(let i=1; i<roads.length; i++) {
        ctx.lineTo(roads[i].x, roads[i].z);
      }
      ctx.closePath();
      ctx.stroke();

      // Center Line
      ctx.beginPath();
      ctx.strokeStyle = COLORS.roadLine;
      ctx.lineWidth = 2;
      ctx.setLineDash([40, 40]);
      ctx.moveTo(roads[0].x, roads[0].z);
      for(let i=1; i<roads.length; i++) {
        ctx.lineTo(roads[i].x, roads[i].z);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 3. Draw AI Vehicles
    worldDataRef.current.aiVehicles.forEach(ai => {
       // Culling
       if (Math.abs(ai.position.x - player.pos.x) > STREAMING_RADIUS || 
           Math.abs(ai.position.z - player.pos.z) > STREAMING_RADIUS) return;

       ctx.save();
       ctx.translate(ai.position.x, ai.position.z);
       ctx.rotate(ai.rotation);
       
       ctx.fillStyle = ai.color;
       ctx.shadowColor = 'black';
       ctx.shadowBlur = 10;
       ctx.fillRect(-10, -20, 20, 40); // Car body
       
       // Headlights
       ctx.fillStyle = '#ffeba7';
       ctx.fillRect(-8, 18, 5, 5);
       ctx.fillRect(3, 18, 5, 5);
       
       ctx.restore();
    });

    // 4. Draw Buildings
    worldDataRef.current.buildings.forEach(b => {
      // Cull
      const dx = b.position.x - player.pos.x;
      const dz = b.position.z - player.pos.z;
      if (dx*dx + dz*dz > STREAMING_RADIUS * STREAMING_RADIUS) return;

      ctx.save();
      ctx.translate(b.position.x, b.position.z);
      ctx.rotate(b.rotation);
      
      // Building Shadow
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(-b.width/2 + 10, -b.depth/2 + 10, b.width, b.depth);

      // Building Body
      ctx.fillStyle = b.color;
      ctx.fillRect(-b.width/2, -b.depth/2, b.width, b.depth);

      // Detail
      ctx.strokeStyle = 'rgba(255,255,255,0.3)';
      ctx.lineWidth = 2;
      ctx.strokeRect(-b.width/2, -b.depth/2, b.width, b.depth);
      
      if (b.type === 'fuel_station') {
        ctx.fillStyle = 'white';
        ctx.font = 'bold 20px Arial';
        ctx.textAlign = 'center';
        ctx.fillText('FUEL', 0, 5);
      }

      ctx.restore();
    });

    // 5. Draw Player
    ctx.restore(); // Back to camera center (HUD space center)

    ctx.save();
    ctx.translate(cx, cy); // Center screen
    ctx.rotate(player.rotation);

    // Player Shadow (scales based on height to simulate jumping)
    const shadowScale = Math.max(0.5, 1 - (player.pos.y / 500));
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.save();
    ctx.scale(shadowScale, shadowScale);
    ctx.fillRect(-12, -24, 24, 48);
    ctx.restore();

    // Apply Jump Offset (Y-axis in local space? No, visual offset)
    // We are top-down. Jumping usually means the sprite gets larger or casts a shadow.
    // Let's scale the car up slightly to simulate getting closer to camera.
    const jumpScale = 1 + (player.pos.y / 1000);
    ctx.scale(jumpScale, jumpScale);

    // Car Body
    ctx.fillStyle = COLORS.player;
    ctx.shadowColor = COLORS.player;
    ctx.shadowBlur = 15;
    ctx.fillRect(-12, -24, 24, 48);

    // Headlights
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#fff';
    ctx.fillRect(-10, 15, 6, 10);
    ctx.fillRect(4, 15, 6, 10);

    // Headlight Beams (Only if on ground approx)
    if (player.pos.y < 50) {
      const grad = ctx.createLinearGradient(0, 25, 0, 300);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.4)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-10, 25);
      ctx.lineTo(-60, 300);
      ctx.lineTo(60, 300);
      ctx.lineTo(10, 25);
      ctx.fill();
    }

    ctx.restore();
  };

  // ==========================================
  // UI HANDLERS
  // ==========================================

  const handleRefuel = () => {
    const cost = 20; 
    if (cash >= cost) {
      setCash(c => c - cost);
      setFuel(100);
      showNotification("Vehicle Refueled!");
      setShowFuelUI(false);
    } else {
      showNotification("Not enough cash!");
    }
  };

  const showNotification = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 3000);
  };

  return (
    <div style={{ 
      width: '100vw', 
      height: '100vh', 
      overflow: 'hidden', 
      background: '#000', 
      color: COLORS.text,
      fontFamily: 'Segoe UI, sans-serif'
    }}>
      <canvas ref={canvasRef} style={{ display: 'block' }} />

      {/* HUD */}
      <div style={{
        position: 'absolute',
        top: 20,
        left: 20,
        padding: 20,
        background: COLORS.uiBg,
        borderRadius: 8,
        border: '1px solid #333',
        minWidth: 200
      }}>
        <h2 style={{ margin: '0 0 10px 0', color: COLORS.player, textTransform: 'uppercase', letterSpacing: 2 }}>Speed Legends</h2>
        <div style={{ marginBottom: 5 }}>
          <span style={{ color: '#aaa' }}>FUEL:</span> 
          <div style={{ 
            height: 10, 
            background: '#333', 
            borderRadius: 5, 
            marginTop: 5,
            overflow: 'hidden'
          }}>
            <div style={{ 
              width: `${fuel}%`, 
              height: '100%', 
              background: fuel < 20 ? 'red' : COLORS.player,
              transition: 'width 0.2s'
            }} />
          </div>
        </div>
        <div>
          <span style={{ color: '#aaa' }}>CASH:</span> 
          <span style={{ float: 'right', color: '#ffd700', fontWeight: 'bold' }}>${cash}</span>
        </div>
      </div>

      {/* CONTROLS */}
      <div style={{
        position: 'absolute',
        bottom: 20,
        left: 20,
        color: '#666',
        fontSize: '12px'
      }}>
        WASD to Drive • SPACE to Jump • E to Interact
      </div>

      {/* INTERACTION PROMPT */}
      {nearbyBuilding && !showFuelUI && (
        <div style={{
          position: 'absolute',
          top: '60%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          background: 'rgba(0,0,0,0.8)',
          padding: '12px 24px',
          borderRadius: 8,
          borderLeft: `4px solid ${COLORS.player}`,
          boxShadow: '0 4px 15px rgba(0,0,0,0.5)',
          pointerEvents: 'none',
          display: 'flex',
          alignItems: 'center',
          gap: '10px'
        }}>
          <div style={{
             background: 'white',
             color: 'black',
             borderRadius: '4px',
             padding: '2px 8px',
             fontWeight: 'bold',
             fontSize: '14px'
          }}>E</div>
          <span style={{ color: 'white', fontWeight: 500, fontSize: '14px', textTransform: 'uppercase', letterSpacing: '1px' }}>
            Enter {nearbyBuilding.type.replace('_', ' ')}
          </span>
        </div>
      )}

      {/* FUEL STATION UI */}
      {showFuelUI && (
        <div style={{
          position: 'absolute',
          top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.7)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backdropFilter: 'blur(5px)'
        }}>
          <div style={{
            background: '#1a1a1a',
            padding: 40,
            borderRadius: 12,
            border: `2px solid ${COLORS.fuelStation}`,
            width: 400,
            textAlign: 'center'
          }}>
            <h1 style={{ color: COLORS.fuelStation, marginTop: 0 }}>FUEL STATION</h1>
            <p style={{ color: '#888' }}>Refuel your vehicle to continue your journey.</p>
            
            <div style={{ margin: '30px 0', fontSize: '24px' }}>
              Price: <span style={{ color: '#ffd700' }}>$20</span>
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
              <button 
                onClick={handleRefuel}
                style={{
                  background: COLORS.fuelStation,
                  color: 'white',
                  border: 'none',
                  padding: '15px 30px',
                  fontSize: '16px',
                  borderRadius: 6,
                  cursor: 'pointer',
                  fontWeight: 'bold'
                }}
              >
                FILL TANK
              </button>
              <button 
                onClick={() => setShowFuelUI(false)}
                style={{
                  background: '#333',
                  color: 'white',
                  border: 'none',
                  padding: '15px 30px',
                  fontSize: '16px',
                  borderRadius: 6,
                  cursor: 'pointer'
                }}
              >
                CANCEL
              </button>
            </div>
          </div>
        </div>
      )}

      {/* NOTIFICATION */}
      {notification && (
        <div style={{
          position: 'absolute',
          top: 20,
          right: 20,
          background: '#333',
          color: 'white',
          padding: '15px 25px',
          borderRadius: 8,
          boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
          animation: 'slideIn 0.3s ease-out'
        }}>
          {notification}
        </div>
      )}
    </div>
  );
};

const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  root.render(<App />);
} else {
  // Fallback if root is missing (though it shouldn't be in a standard setup)
  const div = document.createElement('div');
  div.id = 'root';
  document.body.appendChild(div);
  const root = createRoot(div);
  root.render(<App />);
}

/**
 * Zero-Gravity 2D Interactive Physics Wall
 * - Floating zero-gravity motion with gentle ambient cruise velocity
 * - Soft elastic AABB card-to-card and boundary collisions
 * - Strictly upright cards (0deg rotation) for crisp readability
 * - Center-stage spawn with spring-overshoot bounce & radial nudge
 * - Unified Mouse + Touch drag & throw with tap-to-inspect distinction
 */
(() => {
  class PhysicsWall {
    constructor(stageEl, options = {}) {
      this.stage = stageEl;
      this.onCardClick = options.onCardClick || (() => {});
      this.bodies = new Map(); // id -> body
      this.paused = false;
      this.enabled = true;
      this.rafId = null;
      this.lastTime = 0;
      this.zCounter = 10;
      this.stageWidth = stageEl.clientWidth || 800;
      this.stageHeight = stageEl.clientHeight || 600;

      // Tuning constants (calm zero-gravity float, cushioned collisions)
      this.WALL_PADDING = 14;
      this.CARD_GAP = 8;
      this.RESTITUTION = 0.32;
      this.WALL_RESTITUTION = 0.45;
      this.MIN_DRIFT_SPEED = 10;
      this.CRUISE_SPEED = 18;
      this.MAX_THROW_SPEED = 700;
      this.AIR_DAMPING = 0.965; // smooth settle back to calm float after throw

      this.resizeObserver = new ResizeObserver(() => this.measureStage());
      this.resizeObserver.observe(this.stage);
      this.measureStage();

      this.loop = this.loop.bind(this);
      this.start();
    }

    measureStage() {
      const rect = this.stage.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        this.stageWidth = rect.width;
        this.stageHeight = rect.height;
      }
      // Keep bodies inside resized bounds and re-read their dimensions
      for (const body of this.bodies.values()) {
        this.measureBody(body);
        this.clampToBounds(body);
        this.renderBody(body);
      }
    }

    measureBody(body) {
      const w = body.el.offsetWidth;
      const h = body.el.offsetHeight;
      if (w > 0 && h > 0) {
        body.w = w;
        body.h = h;
        body.mass = Math.max(1, (w * h) / 45000);
      }
    }

    start() {
      if (this.rafId) return;
      this.lastTime = performance.now();
      this.rafId = requestAnimationFrame(this.loop);
    }

    stop() {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    setPaused(paused) {
      this.paused = Boolean(paused);
      if (!this.paused) {
        this.lastTime = performance.now();
      }
    }

    shuffle() {
      if (!this.enabled) return;
      this.measureStage();

      const list = Array.from(this.bodies.values()).filter((b) => !b.isDragging);
      // Fisher-Yates shuffle so buried/corner cards rotate to the front & new spots
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }

      const placed = [];
      const total = list.length;

      list.forEach((b, idx) => {
        this.zCounter += 1;
        b.el.style.zIndex = String(this.zCounter);

        const minX = this.WALL_PADDING;
        const minY = this.WALL_PADDING;
        const maxX = Math.max(minX, this.stageWidth - b.w - this.WALL_PADDING);
        const maxY = Math.max(minY, this.stageHeight - b.h - this.WALL_PADDING);

        let bestX = minX + Math.random() * (maxX - minX);
        let bestY = minY + Math.random() * (maxY - minY);
        let bestOverlap = Infinity;

        for (let attempt = 0; attempt < 20; attempt++) {
          const cx = minX + Math.random() * (maxX - minX);
          const cy = minY + Math.random() * (maxY - minY);
          let overlap = 0;
          for (const other of placed) {
            const ox = Math.min(cx + b.w, other.x + other.w) - Math.max(cx, other.x);
            const oy = Math.min(cy + b.h, other.y + other.h) - Math.max(cy, other.y);
            if (ox > 0 && oy > 0) overlap += ox * oy;
          }
          if (overlap === 0) {
            bestX = cx;
            bestY = cy;
            break;
          }
          if (overlap < bestOverlap) {
            bestOverlap = overlap;
            bestX = cx;
            bestY = cy;
          }
        }

        placed.push({ x: bestX, y: bestY, w: b.w, h: b.h });

        const angle = Math.random() * Math.PI * 2;
        const speed = this.MIN_DRIFT_SPEED + Math.random() * (this.CRUISE_SPEED - this.MIN_DRIFT_SPEED);

        // Authored smooth glide choreography from current spot to shuffled spot
        b.shuffleAnim = {
          startX: b.x,
          startY: b.y,
          targetX: bestX,
          targetY: bestY,
          elapsed: 0,
          delay: total > 1 ? (idx / total) * 0.14 : 0,
          duration: 0.52 + Math.random() * 0.12,
          endVx: Math.cos(angle) * speed,
          endVy: Math.sin(angle) * speed,
        };
      });
    }

    setEnabled(enabled) {
      this.enabled = Boolean(enabled);
      if (this.enabled) {
        this.measureStage();
        for (const body of this.bodies.values()) {
          this.measureBody(body);
          this.clampToBounds(body);
          this.renderBody(body);
        }
        this.lastTime = performance.now();
      } else {
        // Clear inline transform when switching to grid layout
        for (const body of this.bodies.values()) {
          body.el.style.transform = '';
          body.el.style.zIndex = '';
        }
      }
    }

    addBody(id, el, { spawnCenter = false } = {}) {
      if (this.bodies.has(id)) {
        return this.bodies.get(id);
      }

      this.measureStage();

      const body = {
        id,
        el,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        w: el.offsetWidth || 320,
        h: el.offsetHeight || 150,
        mass: 1,
        // Spring bounce animation state (scaleX/scaleY)
        scale: spawnCenter ? 0.55 : 1,
        scaleVel: spawnCenter ? 6.5 : 0,
        squashX: 1,
        squashY: 1,
        // Wander phase for gentle organic zero-G drift
        wanderAngle: Math.random() * Math.PI * 2,
        wanderSpeed: 0.45 + Math.random() * 0.45,
        // Pointer drag state
        isDragging: false,
        pointerId: null,
        dragOffsetX: 0,
        dragOffsetY: 0,
        downClientX: 0,
        downClientY: 0,
        downTime: 0,
        movedBeyondTap: false,
        history: [],
      };

      this.measureBody(body);

      const angle = Math.random() * Math.PI * 2;
      const speed = this.MIN_DRIFT_SPEED + Math.random() * (this.CRUISE_SPEED - this.MIN_DRIFT_SPEED);

      if (spawnCenter) {
        // Spawn right at center of screen with gentle bounce & soft radial push
        body.x = (this.stageWidth - body.w) / 2;
        body.y = (this.stageHeight - body.h) / 2;
        body.vx = Math.cos(angle) * (speed * 1.2);
        body.vy = Math.sin(angle) * (speed * 1.2);
        this.zCounter += 1;
        el.style.zIndex = String(this.zCounter);

        // Gently push nearby cards outward so the new card emerges cleanly at center
        this.applyRadialNudge(
          body.x + body.w / 2,
          body.y + body.h / 2,
          Math.max(body.w, body.h) * 1.2,
          105
        );
      } else {
        // Initial spread without stacking on top of each other
        const pos = this.findInitialSpot(body.w, body.h);
        body.x = pos.x;
        body.y = pos.y;
        body.vx = Math.cos(angle) * speed;
        body.vy = Math.sin(angle) * speed;
      }

      this.clampToBounds(body);
      this.bindPointerEvents(body);
      this.bodies.set(id, body);

      if (this.enabled) {
        this.renderBody(body);
      }

      return body;
    }

    removeBody(id) {
      const body = this.bodies.get(id);
      if (!body) return;
      if (body.cleanup) body.cleanup();
      this.bodies.delete(id);
    }

    clear() {
      for (const body of this.bodies.values()) {
        if (body.cleanup) body.cleanup();
      }
      this.bodies.clear();
    }

    findInitialSpot(w, h) {
      const minX = this.WALL_PADDING;
      const minY = this.WALL_PADDING;
      const maxX = Math.max(minX, this.stageWidth - w - this.WALL_PADDING);
      const maxY = Math.max(minY, this.stageHeight - h - this.WALL_PADDING);

      let bestX = minX + Math.random() * (maxX - minX);
      let bestY = minY + Math.random() * (maxY - minY);
      let bestOverlap = Infinity;

      for (let attempt = 0; attempt < 28; attempt++) {
        const cx = minX + Math.random() * (maxX - minX);
        const cy = minY + Math.random() * (maxY - minY);
        let overlap = 0;

        for (const other of this.bodies.values()) {
          const ox = Math.min(cx + w, other.x + other.w) - Math.max(cx, other.x);
          const oy = Math.min(cy + h, other.y + other.h) - Math.max(cy, other.y);
          if (ox > 0 && oy > 0) {
            overlap += ox * oy;
          }
        }

        if (overlap === 0) {
          return { x: cx, y: cy };
        }
        if (overlap < bestOverlap) {
          bestOverlap = overlap;
          bestX = cx;
          bestY = cy;
        }
      }

      return { x: bestX, y: bestY };
    }

    applyRadialNudge(cx, cy, radius, strength) {
      for (const other of this.bodies.values()) {
        if (other.isDragging) continue;
        const ox = other.x + other.w / 2;
        const oy = other.y + other.h / 2;
        let dx = ox - cx;
        let dy = oy - cy;
        let dist = Math.hypot(dx, dy);
        if (dist < 1) {
          const a = Math.random() * Math.PI * 2;
          dx = Math.cos(a);
          dy = Math.sin(a);
          dist = 1;
        }
        if (dist < radius) {
          const falloff = 1 - dist / radius;
          other.vx += (dx / dist) * strength * falloff;
          other.vy += (dy / dist) * strength * falloff;
        }
      }
    }

    bindPointerEvents(body) {
      const el = body.el;

      const onPointerDown = (e) => {
        if (!this.enabled) return;
        if (e.button !== 0 && e.pointerType === 'mouse') return;

        e.preventDefault();
        el.setPointerCapture?.(e.pointerId);

        const stageRect = this.stage.getBoundingClientRect();
        const px = e.clientX - stageRect.left;
        const py = e.clientY - stageRect.top;

        body.isDragging = true;
        body.shuffleAnim = null;
        body.pointerId = e.pointerId;
        body.dragOffsetX = px - body.x;
        body.dragOffsetY = py - body.y;
        body.downClientX = e.clientX;
        body.downClientY = e.clientY;
        body.downTime = performance.now();
        body.movedBeyondTap = false;
        body.vx = 0;
        body.vy = 0;
        body.history = [{ x: body.x, y: body.y, t: body.downTime }];

        this.zCounter += 1;
        el.style.zIndex = String(this.zCounter);
        el.classList.add('is-dragging');
      };

      const onPointerMove = (e) => {
        if (!body.isDragging || e.pointerId !== body.pointerId) return;

        const distFromDown = Math.hypot(
          e.clientX - body.downClientX,
          e.clientY - body.downClientY
        );
        if (distFromDown > 7) {
          body.movedBeyondTap = true;
        }

        const stageRect = this.stage.getBoundingClientRect();
        const targetX = e.clientX - stageRect.left - body.dragOffsetX;
        const targetY = e.clientY - stageRect.top - body.dragOffsetY;

        const now = performance.now();
        const prev = body.history[body.history.length - 1];
        if (prev && now - prev.t > 0) {
          const dt = (now - prev.t) / 1000;
          body.vx = (targetX - prev.x) / dt;
          body.vy = (targetY - prev.y) / dt;
        }

        body.x = targetX;
        body.y = targetY;
        this.clampToBounds(body);

        body.history.push({ x: body.x, y: body.y, t: now });
        // Keep only the last 90ms of pointer samples for crisp throw release
        const cutoff = now - 90;
        while (body.history.length > 2 && body.history[0].t < cutoff) {
          body.history.shift();
        }

        this.renderBody(body);
      };

      const finishDrag = (e) => {
        if (!body.isDragging || e.pointerId !== body.pointerId) return;

        body.isDragging = false;
        body.pointerId = null;
        el.classList.remove('is-dragging');
        if (el.hasPointerCapture?.(e.pointerId)) {
          el.releasePointerCapture(e.pointerId);
        }

        const now = performance.now();
        const wasTap = !body.movedBeyondTap && now - body.downTime < 280;

        if (wasTap) {
          // Restore gentle drift and open Spotlight
          const a = Math.random() * Math.PI * 2;
          body.vx = Math.cos(a) * this.MIN_DRIFT_SPEED;
          body.vy = Math.sin(a) * this.MIN_DRIFT_SPEED;
          this.onCardClick(body.id);
          return;
        }

        // Compute throw velocity from recent pointer window
        const first = body.history[0];
        const last = body.history[body.history.length - 1];
        if (first && last && last.t - first.t > 8) {
          const dt = (last.t - first.t) / 1000;
          let vx = (last.x - first.x) / dt;
          let vy = (last.y - first.y) / dt;
          const speed = Math.hypot(vx, vy);
          if (speed > this.MAX_THROW_SPEED) {
            const factor = this.MAX_THROW_SPEED / speed;
            vx *= factor;
            vy *= factor;
          }
          body.vx = vx;
          body.vy = vy;
        }

        // Ensure card still drifts gently even if dropped softly
        if (Math.hypot(body.vx, body.vy) < this.MIN_DRIFT_SPEED) {
          const a = Math.random() * Math.PI * 2;
          body.vx = Math.cos(a) * this.MIN_DRIFT_SPEED;
          body.vy = Math.sin(a) * this.MIN_DRIFT_SPEED;
        }
      };

      el.addEventListener('pointerdown', onPointerDown);
      el.addEventListener('pointermove', onPointerMove);
      el.addEventListener('pointerup', finishDrag);
      el.addEventListener('pointercancel', finishDrag);

      body.cleanup = () => {
        el.removeEventListener('pointerdown', onPointerDown);
        el.removeEventListener('pointermove', onPointerMove);
        el.removeEventListener('pointerup', finishDrag);
        el.removeEventListener('pointercancel', finishDrag);
      };
    }

    clampToBounds(body) {
      const minX = this.WALL_PADDING;
      const minY = this.WALL_PADDING;
      const maxX = Math.max(minX, this.stageWidth - body.w - this.WALL_PADDING);
      const maxY = Math.max(minY, this.stageHeight - body.h - this.WALL_PADDING);

      if (body.x < minX) body.x = minX;
      if (body.x > maxX) body.x = maxX;
      if (body.y < minY) body.y = minY;
      if (body.y > maxY) body.y = maxY;
    }

    triggerSquash(body, axis, intensity) {
      const amount = Math.min(0.024, intensity * 0.00008);
      if (axis === 'x') {
        body.squashX = 1 - amount;
        body.squashY = 1 + amount * 0.6;
      } else {
        body.squashY = 1 - amount;
        body.squashX = 1 + amount * 0.6;
      }
    }

    step(dt) {
      const list = Array.from(this.bodies.values());
      const minX = this.WALL_PADDING;
      const minY = this.WALL_PADDING;

      // 1. Integrate motion, spring bounce, and wall bounces
      for (const b of list) {
        // Cushioned spawn bounce spring (stiffness 180, critically damped)
        if (Math.abs(1 - b.scale) > 0.001 || Math.abs(b.scaleVel) > 0.01) {
          const springForce = (1 - b.scale) * 180;
          b.scaleVel += springForce * dt;
          b.scaleVel *= Math.pow(0.00005, dt);
          b.scale += b.scaleVel * dt;
        } else {
          b.scale = 1;
          b.scaleVel = 0;
        }

        // Relax subtle collision squash back to 1
        b.squashX += (1 - b.squashX) * Math.min(1, dt * 14);
        b.squashY += (1 - b.squashY) * Math.min(1, dt * 14);

        if (b.isDragging) continue;

        // Smooth shuffle glide interpolation (exponential ease-out + subtle mid-flight lift)
        if (b.shuffleAnim) {
          const anim = b.shuffleAnim;
          anim.elapsed += dt;
          if (anim.elapsed >= anim.delay) {
            const rawT = Math.min(1, (anim.elapsed - anim.delay) / anim.duration);
            // Quintic ease-out for silky deceleration
            const ease = 1 - Math.pow(1 - rawT, 4);
            b.x = anim.startX + (anim.targetX - anim.startX) * ease;
            b.y = anim.startY + (anim.targetY - anim.startY) * ease;
            // Gentle mid-flight lift (peaks at +4% in middle of glide)
            b.scale = 1 + Math.sin(rawT * Math.PI) * 0.04;
            if (rawT >= 1) {
              b.scale = 1;
              b.scaleVel = 0;
              b.vx = anim.endVx;
              b.vy = anim.endVy;
              b.shuffleAnim = null;
            }
          }
          continue;
        }

        // Gentle zero-gravity ambient wander so cards float calmly
        b.wanderAngle += b.wanderSpeed * dt;
        b.vx += Math.cos(b.wanderAngle) * 2.5 * dt;
        b.vy += Math.sin(b.wanderAngle) * 2.5 * dt;

        // Soft velocity regulation (bleed excess throw energy, sustain calm float)
        const speed = Math.hypot(b.vx, b.vy);
        if (speed > this.CRUISE_SPEED) {
          const damp = Math.pow(this.AIR_DAMPING, dt * 60);
          b.vx *= damp;
          b.vy *= damp;
        } else if (speed < this.MIN_DRIFT_SPEED && speed > 0.001) {
          const boost = 1 + (1.4 * dt);
          b.vx *= boost;
          b.vy *= boost;
        } else if (speed <= 0.001) {
          const a = Math.random() * Math.PI * 2;
          b.vx = Math.cos(a) * this.MIN_DRIFT_SPEED;
          b.vy = Math.sin(a) * this.MIN_DRIFT_SPEED;
        }

        b.x += b.vx * dt;
        b.y += b.vy * dt;

        // Soft elastic boundary collisions
        const maxX = Math.max(minX, this.stageWidth - b.w - this.WALL_PADDING);
        const maxY = Math.max(minY, this.stageHeight - b.h - this.WALL_PADDING);

        if (b.x < minX) {
          b.x = minX;
          this.triggerSquash(b, 'x', Math.abs(b.vx));
          b.vx = Math.abs(b.vx) * this.WALL_RESTITUTION;
        } else if (b.x > maxX) {
          b.x = maxX;
          this.triggerSquash(b, 'x', Math.abs(b.vx));
          b.vx = -Math.abs(b.vx) * this.WALL_RESTITUTION;
        }

        if (b.y < minY) {
          b.y = minY;
          this.triggerSquash(b, 'y', Math.abs(b.vy));
          b.vy = Math.abs(b.vy) * this.WALL_RESTITUTION;
        } else if (b.y > maxY) {
          b.y = maxY;
          this.triggerSquash(b, 'y', Math.abs(b.vy));
          b.vy = -Math.abs(b.vy) * this.WALL_RESTITUTION;
        }
      }

      // 2. Pairwise soft elastic card-to-card collisions (AABB, upright 0deg)
      const gap = this.CARD_GAP;
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        if (a.shuffleAnim) continue;
        const ax = a.x + a.w / 2;
        const ay = a.y + a.h / 2;

        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          if (b.shuffleAnim) continue;
          const bx = b.x + b.w / 2;
          const by = b.y + b.h / 2;

          const dx = bx - ax;
          const dy = by - ay;
          const overlapX = (a.w + b.w) / 2 + gap - Math.abs(dx);
          const overlapY = (a.h + b.h) / 2 + gap - Math.abs(dy);

          if (overlapX <= 0 || overlapY <= 0) continue;

          // Resolve along axis of least penetration
          let nx = 0;
          let ny = 0;
          let penetration = 0;

          if (overlapX < overlapY) {
            nx = dx >= 0 ? 1 : -1;
            penetration = overlapX;
          } else {
            ny = dy >= 0 ? 1 : -1;
            penetration = overlapY;
          }

          const invMassA = a.isDragging ? 0 : 1 / a.mass;
          const invMassB = b.isDragging ? 0 : 1 / b.mass;
          const invMassSum = invMassA + invMassB;
          if (invMassSum === 0) continue;

          // Soft positional correction (prevents sticky jitter)
          const corr = penetration * 0.55 / invMassSum;
          a.x -= nx * corr * invMassA;
          a.y -= ny * corr * invMassA;
          b.x += nx * corr * invMassB;
          b.y += ny * corr * invMassB;

          // Relative velocity along collision normal
          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const velAlongNormal = rvx * nx + rvy * ny;

          if (velAlongNormal < 0) {
            const impulse = (-(1 + this.RESTITUTION) * velAlongNormal) / invMassSum;
            a.vx -= impulse * nx * invMassA;
            a.vy -= impulse * ny * invMassA;
            b.vx += impulse * nx * invMassB;
            b.vy += impulse * ny * invMassB;

            const impact = Math.abs(velAlongNormal);
            const axis = nx !== 0 ? 'x' : 'y';
            if (!a.isDragging) this.triggerSquash(a, axis, impact);
            if (!b.isDragging) this.triggerSquash(b, axis, impact);
          } else if (a.isDragging || b.isDragging) {
            // Dragged card smoothly nudges stationary/receding card out of the way
            const push = 55;
            if (!a.isDragging) {
              a.vx -= nx * push * dt * 8;
              a.vy -= ny * push * dt * 8;
            }
            if (!b.isDragging) {
              b.vx += nx * push * dt * 8;
              b.vy += ny * push * dt * 8;
            }
          }
        }
      }

      // 3. Commit GPU-accelerated transforms (always strictly upright 0deg)
      for (const b of list) {
        this.clampToBounds(b);
        this.renderBody(b);
      }
    }

    renderBody(body) {
      const sx = body.scale * body.squashX;
      const sy = body.scale * body.squashY;
      body.el.style.transform = `translate3d(${body.x.toFixed(1)}px, ${body.y.toFixed(1)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
    }

    loop(now) {
      const rawDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      // Clamp dt to avoid jumps when tab is backgrounded
      const dt = Math.min(rawDt, 0.033);

      if (this.enabled && !this.paused && dt > 0) {
        this.step(dt);
      }

      this.rafId = requestAnimationFrame(this.loop);
    }
  }

  window.PhysicsWall = PhysicsWall;
})();

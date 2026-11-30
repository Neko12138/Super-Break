const GAME_WIDTH = 1920;
const GAME_HEIGHT = 1080;
const WALL_MARGIN = 80;
const FIELD_TOP = 90;
const PADDLE_Y = 935;
const PADDLE_WIDTH = 290;
const BALL_RADIUS = 10;
const BALL_SPEED = 850;
const MIDDLE_LAYER = 1;
const BRICK_POINTS = 100;
const DEPTH_BONUS = 100;
const DEPTH_TRAVEL_MS = 240;

// Physics runs in the same X/Y space on every layer. Only drawing uses this projection.
const LAYERS = [
    { name: 'NEAR', scale: 0.98, top: 262, color: 0xffa86e, speed: 0.85, speedLabel: 'SLOW' },
    { name: 'MID', scale: 0.83, top: 193, color: 0x60efdc, speed: 1, speedLabel: 'MEDIUM' },
    { name: 'FAR', scale: 0.68, top: 124, color: 0xba9bff, speed: 1.25, speedLabel: 'FAST' }
];

class GameScene extends Phaser.Scene {
    constructor() {
        super('GameScene');
    }

    create() {
        this.layer = MIDDLE_LAYER;
        this.depthFrom = MIDDLE_LAYER;
        this.depthStartedAt = -DEPTH_TRAVEL_MS;
        this.lives = 3;
        this.score = 0;
        this.depthShot = false;
        this.started = false;
        this.finished = false;
        this.pointerX = null;
        this.ballTrail = [];
        this.nextTrailSample = 0;
        this.hitFeedbackUntil = 0;

        this.physics.world.setBounds(WALL_MARGIN, FIELD_TOP, GAME_WIDTH - 2 * WALL_MARGIN, GAME_HEIGHT);
        this.physics.world.setBoundsCollision(true, true, true, false);

        this.playfield = this.add.graphics();
        this.paddle = this.add.rectangle(GAME_WIDTH / 2, PADDLE_Y, PADDLE_WIDTH, 24).setVisible(false);
        this.physics.add.existing(this.paddle);
        this.paddle.body.setImmovable(true);

        this.ball = this.add.circle(GAME_WIDTH / 2, PADDLE_Y - 42, BALL_RADIUS).setVisible(false);
        this.physics.add.existing(this.ball);
        this.ball.body.setCircle(BALL_RADIUS).setBounce(1).setCollideWorldBounds(true);

        this.bricks = this.physics.add.staticGroup();
        this.createBricks();

        this.physics.add.collider(this.ball, this.paddle, this.onPaddleHit,
            (ball) => this.started && ball.body.velocity.y > 0, this);
        this.physics.add.collider(this.ball, this.bricks, this.onBrickHit,
            (ball, brick) => this.started && brick.layer === this.layer && this.depthProgress() === 1, this);

        this.hud = this.add.text(48, 30, '', { fontFamily: 'monospace', fontSize: '28px' });
        this.layerProgress = this.add.text(GAME_WIDTH - 48, 30, '', {
            fontFamily: 'monospace', fontSize: '26px'
        }).setOrigin(1, 0);
        this.add.text(1868, 242, 'Z', {
            fontFamily: 'monospace', fontSize: '26px', color: '#ffffff'
        }).setOrigin(0.5);
        for (const [index, layer] of LAYERS.entries()) {
            this.add.text(1868, 347 + index * 176, layer.name, {
                fontFamily: 'monospace', fontSize: '19px',
                color: `#${layer.color.toString(16).padStart(6, '0')}`
            }).setOrigin(0.5);
        }
        this.hitFeedback = this.add.text(48, 980, '', {
            fontFamily: 'monospace', fontSize: '25px', color: '#ffffff'
        });
        this.add.text(48, 1024, 'MOUSE / A D / ARROWS TO MOVE     CLICK / SPACE TO SERVE',
            { fontFamily: 'monospace', fontSize: '25px', color: '#9eabc4' });
        this.status = this.add.text(GAME_WIDTH / 2, 540, '', {
            fontFamily: 'monospace', fontSize: '34px', backgroundColor: '#101523',
            padding: { x: 20, y: 12 }
        }).setOrigin(0.5);
        this.zoneLabels = ['FAR', 'STAY', 'NEAR'].map((label) =>
            this.add.text(0, 0, label, {
                fontFamily: 'monospace', fontSize: '22px', fontStyle: 'bold', color: '#090d18'
            }).setOrigin(0.5));

        this.createControls();
        this.drawPlayfield();
    }

    createBricks() {
        const positions = [
            [[445, 330], [960, 420], [1475, 330]],
            [[600, 280], [960, 375], [1320, 280]],
            [[480, 230], [960, 315], [1440, 230]]
        ];
        LAYERS.forEach((_, layer) => {
            for (const [x, y] of positions[layer]) {
                const brick = this.add.rectangle(x, y, 220, 48).setVisible(false);
                brick.layer = layer;
                this.bricks.add(brick);
            }
        });
    }

    createControls() {
        this.cursors = this.input.keyboard.createCursorKeys();
        this.keys = this.input.keyboard.addKeys('A,D');
        this.input.keyboard.on('keydown-SPACE', this.handleAction, this);
        this.input.on('pointermove', (pointer) => { this.pointerX = pointer.worldX; });
        this.input.on('pointerdown', (pointer) => {
            this.pointerX = pointer.worldX;
            this.handleAction();
        });
        this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
            this.input.keyboard.off('keydown-SPACE', this.handleAction, this);
        });
    }

    handleAction() {
        if (this.finished) {
            this.scene.restart();
        } else if (!this.started) {
            this.updatePaddle(0);
            this.ball.body.reset(this.paddle.x, PADDLE_Y - 42);
            this.started = true;
            this.ball.body.setVelocity(0, -BALL_SPEED * LAYERS[this.layer].speed);
        }
    }

    onPaddleHit(ball, paddle) {
        const offset = Phaser.Math.Clamp(
            (ball.body.center.x - paddle.body.center.x) / (PADDLE_WIDTH / 2), -1, 1
        );
        const layerStep = offset < -1 / 3 ? 1 : offset > 1 / 3 ? -1 : 0;
        const previousLayer = this.layer;
        const depthBeforeHit = this.currentDepth();
        this.layer = Phaser.Math.Clamp(this.layer + layerStep, 0, LAYERS.length - 1);
        const { name, speedLabel } = LAYERS[this.layer];
        this.depthShot = previousLayer !== this.layer;
        if (this.depthShot) {
            this.depthFrom = depthBeforeHit;
            this.depthStartedAt = this.time.now;
            this.hitFeedback.setText(`${LAYERS[previousLayer].name} → ${name} / ${speedLabel} / BONUS SHOT`);
        } else {
            const reason = layerStep === 0 ? 'CENTER HIT' : 'DEPTH LIMIT';
            this.hitFeedback.setText(`${reason} / STAY AT ${name}`);
        }
        this.hitFeedbackUntil = this.time.now + 900;

        const angle = offset * Math.PI / 3;
        const speed = BALL_SPEED * LAYERS[this.layer].speed;
        ball.body.setVelocity(Math.sin(angle) * speed, -Math.cos(angle) * speed);
    }

    onBrickHit(ball, brick) {
        const bonus = this.depthShot ? DEPTH_BONUS : 0;
        this.depthShot = false;
        this.score += BRICK_POINTS + bonus;
        brick.destroy();
        const remaining = this.bricks.getChildren().some((other) => other.layer === this.layer);
        const points = bonus ? `DEPTH SHOT +${BRICK_POINTS + bonus}` : `BRICK +${BRICK_POINTS}`;
        const cleared = remaining ? '' : ` / ${LAYERS[this.layer].name} CLEARED`;
        this.hitFeedback.setText(points + cleared);
        this.hitFeedbackUntil = this.time.now + 1100;
        if (this.bricks.getLength() === 0) {
            this.endGame(`ALL LAYERS CLEARED / SCORE ${this.score}`);
        }
    }

    endGame(message) {
        this.finished = true;
        this.started = false;
        this.ball.body.stop();
        this.status.setText(`${message}  /  CLICK OR SPACE TO RESTART`);
    }

    updatePaddle(delta) {
        const left = this.cursors.left.isDown || this.keys.A.isDown;
        const right = this.cursors.right.isDown || this.keys.D.isDown;
        const direction = Number(right) - Number(left);
        const { scale } = this.depthProjection(this.currentDepth());
        let x = this.paddle.x;
        if (direction !== 0) {
            this.pointerX = null;
            x += direction * 1200 * delta / 1000;
        } else if (this.pointerX !== null) {
            x = GAME_WIDTH / 2 + (this.pointerX - GAME_WIDTH / 2) / scale;
        }
        const halfWidth = PADDLE_WIDTH / 2;
        this.paddle.body.reset(
            Phaser.Math.Clamp(x, WALL_MARGIN + halfWidth, GAME_WIDTH - WALL_MARGIN - halfWidth),
            PADDLE_Y
        );
    }

    depthProgress() {
        return Phaser.Math.Clamp((this.time.now - this.depthStartedAt) / DEPTH_TRAVEL_MS, 0, 1);
    }

    currentDepth() {
        const progress = this.depthProgress();
        const eased = progress * progress * (3 - 2 * progress);
        return this.depthFrom + (this.layer - this.depthFrom) * eased;
    }

    depthProjection(depth) {
        const lower = Math.floor(depth);
        const near = LAYERS[lower];
        const far = LAYERS[Math.min(lower + 1, LAYERS.length - 1)];
        const fraction = depth - lower;
        return {
            scale: near.scale + (far.scale - near.scale) * fraction,
            top: near.top + (far.top - near.top) * fraction
        };
    }

    project(x, y, depth) {
        const { scale, top } = this.depthProjection(depth);
        return {
            x: GAME_WIDTH / 2 + (x - GAME_WIDTH / 2) * scale,
            y: top + (y - FIELD_TOP) * scale * 0.76
        };
    }

    drawPlayfield() {
        const g = this.playfield;
        g.clear();
        const depth = this.currentDepth();
        const axisX = 1868;
        const axisTop = 320;
        const axisSpacing = 176;
        g.lineStyle(2, 0x8093be, 0.55);
        g.lineBetween(axisX, axisTop, axisX, axisTop + 2 * axisSpacing);
        for (const [index, layer] of LAYERS.entries()) {
            g.fillStyle(layer.color, 0.45);
            g.fillCircle(axisX, axisTop + index * axisSpacing, 7);
        }
        g.fillStyle(0xffffff);
        g.fillCircle(axisX, axisTop + depth * axisSpacing, 9);

        const rightWall = GAME_WIDTH - WALL_MARGIN;
        const bricksByLayer = [0, 0, 0];
        const corners = [[WALL_MARGIN, FIELD_TOP], [rightWall, FIELD_TOP],
            [WALL_MARGIN, PADDLE_Y], [rightWall, PADDLE_Y]];
        g.lineStyle(2, 0x8093be, 0.35);
        for (const [x, y] of corners) {
            const near = this.project(x, y, 0);
            const far = this.project(x, y, 2);
            g.lineBetween(near.x, near.y, far.x, far.y);
        }

        for (let layer = LAYERS.length - 1; layer >= 0; layer -= 1) {
            const { color, scale } = LAYERS[layer];
            const active = layer === this.layer;
            const topLeft = this.project(WALL_MARGIN, FIELD_TOP, layer);
            const bottomRight = this.project(rightWall, PADDLE_Y, layer);
            g.lineStyle(active ? 4 : 2, color, active ? 0.7 : 0.28);
            g.strokeRect(topLeft.x, topLeft.y, bottomRight.x - topLeft.x, bottomRight.y - topLeft.y);

            for (const brick of this.bricks.getChildren()) {
                if (brick.layer !== layer) {
                    continue;
                }
                bricksByLayer[layer] += 1;
                const point = this.project(brick.x - brick.width / 2, brick.y - brick.height / 2, layer);
                const width = brick.width * scale;
                const height = brick.height * scale * 0.76;
                g.fillStyle(color, active ? 0.32 : 0.09);
                g.fillRect(point.x, point.y, width, height);
                g.lineStyle(active ? 3 : 2, color, active ? 1 : 0.43);
                g.strokeRect(point.x, point.y, width, height);
            }
        }

        const { name, color, speedLabel } = LAYERS[this.layer];
        const { scale } = this.depthProjection(depth);
        const zoneWidth = PADDLE_WIDTH / 3;
        const zoneColors = [LAYERS[2].color, color, LAYERS[0].color];
        const paddleLeft = this.project(this.paddle.x - PADDLE_WIDTH / 2, PADDLE_Y, depth);
        const paddleWidth = PADDLE_WIDTH * scale;
        // Keep the visible height readable even while the paddle shrinks in depth.
        g.fillStyle(0x090d18);
        g.fillRect(paddleLeft.x - 4, paddleLeft.y - 20, paddleWidth + 8, 40);
        g.lineStyle(2, 0xffffff);
        g.strokeRect(paddleLeft.x - 3, paddleLeft.y - 19, paddleWidth + 6, 38);
        this.zoneLabels.forEach((label, zone) => {
            const left = paddleLeft.x + zone * zoneWidth * scale;
            const atLimit = (zone === 0 && this.layer === 2) || (zone === 2 && this.layer === 0);
            g.fillStyle(atLimit ? 0x333c50 : zoneColors[zone]);
            g.fillRect(left + 2, paddleLeft.y - 15, zoneWidth * scale - 4, 30);
            label.setPosition(left + zoneWidth * scale / 2, paddleLeft.y)
                .setColor(atLimit ? '#e3ebff' : '#090d18');
        });

        this.ballTrail.forEach((point, index) => {
            const strength = (index + 1) / this.ballTrail.length;
            g.fillStyle(color, 0.38 * strength);
            g.fillCircle(point.x, point.y, 3 + 4 * strength);
        });
        const ball = this.project(this.ball.x, this.ball.y, depth);
        g.fillStyle(color, 0.25);
        g.fillCircle(ball.x, ball.y, Math.max(9, BALL_RADIUS * scale) * 2);
        g.lineStyle(2, color);
        g.strokeCircle(ball.x, ball.y, Math.max(9, BALL_RADIUS * scale) + 2);
        g.fillStyle(0xffffff, 1);
        g.fillCircle(ball.x, ball.y, Math.max(9, BALL_RADIUS * scale));

        const depthLabel = this.depthProgress() === 1 ? name : `TO ${name}`;
        this.hud.setText(`DEPTH ${depthLabel}    SPEED ${speedLabel}    SCORE ${this.score}    LIVES ${this.lives}`);
        this.hud.setTint(color);
        this.layerProgress.setText(LAYERS.map((layer, index) =>
            `${layer.name}: ${bricksByLayer[index] || 'CLEAR'}`).join('    '));
        this.status.setVisible(!this.started);
        if (!this.started && !this.finished) {
            this.status.setText('CLICK / SPACE TO SERVE');
        }
    }

    update(time, delta) {
        if (!this.finished) {
            this.updatePaddle(delta);
            if (this.started && this.ball.y > GAME_HEIGHT) {
                this.lives -= 1;
                this.depthShot = false;
                this.ball.body.stop();
                if (this.lives === 0) {
                    this.endGame(`GAME OVER / SCORE ${this.score}`);
                } else {
                    this.layer = MIDDLE_LAYER;
                    this.depthFrom = MIDDLE_LAYER;
                    this.depthStartedAt = time - DEPTH_TRAVEL_MS;
                    this.started = false;
                }
            }
            if (!this.started && !this.finished) {
                this.ball.body.reset(this.paddle.x, PADDLE_Y - 42);
            }
        }
        if (!this.started) {
            this.ballTrail.length = 0;
        } else if (time >= this.nextTrailSample) {
            this.ballTrail.push(this.project(this.ball.x, this.ball.y, this.currentDepth()));
            if (this.ballTrail.length > 6) {
                this.ballTrail.shift();
            }
            this.nextTrailSample = time + 25;
        }
        if (!this.started || time >= this.hitFeedbackUntil) {
            this.hitFeedback.setText(this.depthShot
                ? 'BONUS SHOT / HIT A BRICK BEFORE THE NEXT PADDLE BOUNCE'
                : 'CLEAR ALL 3 LAYERS / HIT A BRICK AFTER SWITCHING DEPTH FOR BONUS POINTS');
        }
        this.drawPlayfield();
    }
}

new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game-container',
    width: GAME_WIDTH,
    height: GAME_HEIGHT,
    backgroundColor: '#090d18',
    scene: GameScene,
    physics: {
        default: 'arcade',
        arcade: { gravity: { y: 0 } }
    },
    scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH
    }
});

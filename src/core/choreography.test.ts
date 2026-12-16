import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateIntroFrame,
  VARIANT_CONFIGS,
  VARIANT_LIST,
  IntroVariantId,
} from './choreography';
import { buildLogoHalfGeometries } from './logoGeometry';

test('all 3 two-half intro variants have valid timing windows', () => {
  assert.equal(VARIANT_LIST.length, 3);
  for (const cfg of VARIANT_LIST) {
    assert.ok(cfg.duration >= 3.0 && cfg.duration <= 4.0);
    assert.ok(cfg.revealEndTime > 0.7 && cfg.revealEndTime < cfg.splitStartTime);
    assert.ok(cfg.splitStartTime < cfg.duration);
  }
});

test('logo stays seamlessly fused during reveal & hold, then splits cleanly left and right', () => {
  const variants: IntroVariantId[] = ['clean-split', 'gate-swing', 'depth-slide'];
  for (const v of variants) {
    const cfg = VARIANT_CONFIGS[v];

    const start = evaluateIntroFrame(v, 0);
    assert.equal(start.halves.leftHalf.x, 0);
    assert.equal(start.halves.rightHalf.x, 0);
    assert.equal(start.halves.leftHalf.opacity, 0);
    assert.equal(start.fx.shutterOpen, 0);

    const hold = evaluateIntroFrame(v, (cfg.revealEndTime + cfg.splitStartTime) / 2);
    assert.equal(hold.halves.leftHalf.x, 0);
    assert.equal(hold.halves.rightHalf.x, 0);
    assert.equal(hold.halves.leftHalf.opacity, 1);
    assert.equal(hold.fx.wordmarkOpacity, 1);

    const end = evaluateIntroFrame(v, cfg.duration);
    assert.ok(end.halves.leftHalf.x < -3, `${v}: LeftHalf must part to the left`);
    assert.ok(end.halves.rightHalf.x > 3, `${v}: RightHalf must part to the right`);
    assert.equal(end.fx.shutterOpen, 1);
  }
});

test('inspect split mode parts leftHalf and rightHalf symmetrically', () => {
  const closed = evaluateIntroFrame('clean-split', 0, 0);
  assert.equal(closed.halves.leftHalf.x, 0);
  assert.equal(closed.halves.rightHalf.x, 0);

  const open = evaluateIntroFrame('clean-split', 0, 1);
  assert.equal(open.halves.leftHalf.x, -open.halves.rightHalf.x);
  assert.ok(open.halves.rightHalf.x > 0.5);
});

test('seamless two-half 3D geometry builds cleanly with vertex gradient colors', () => {
  const left = buildLogoHalfGeometries('leftHalf');
  const right = buildLogoHalfGeometries('rightHalf');
  assert.ok(left.main.attributes.position.count > 200);
  assert.ok(right.main.attributes.position.count > 200);
  assert.equal(left.main.attributes.color.count, left.main.attributes.position.count);
  left.main.dispose();
  left.rimHalo.dispose();
  right.main.dispose();
  right.rimHalo.dispose();
});

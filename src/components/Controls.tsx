import React, { useRef, useState, useCallback } from 'react';

interface ControlsProps {
  onLeftChange: (throttle: number, yaw: number) => void;
  onRightChange: (pitch: number, roll: number) => void;
  disabled: boolean;
  rotatedLandscape?: boolean;
}

export const Controls: React.FC<ControlsProps> = ({
  onLeftChange,
  onRightChange,
  disabled,
  rotatedLandscape = false,
}) => {
  const leftStickRef = useRef<HTMLDivElement>(null);
  const rightStickRef = useRef<HTMLDivElement>(null);

  const [leftPos, setLeftPos] = useState({ x: 0, y: 0 });
  const [rightPos, setRightPos] = useState({ x: 0, y: 0 });

  const leftPointerId = useRef<number | null>(null);
  const rightPointerId = useRef<number | null>(null);

  const maxDist = 44;
  const deadzone = 0.1;

  const applyExpo = (val: number) => {
    const abs = Math.abs(val);
    if (abs < deadzone) return 0;
    const adjusted = (abs - deadzone) / (1 - deadzone);
    return Math.sign(val) * Math.pow(adjusted, 1.65);
  };

  const updateStick = useCallback(
    (clientX: number, clientY: number, rect: DOMRect, isLeft: boolean) => {
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;

      const rawDx = clientX - cx;
      const rawDy = clientY - cy;
      let dx = rotatedLandscape ? rawDy : rawDx;
      let dy = rotatedLandscape ? -rawDx : rawDy;
      const dist = Math.hypot(dx, dy);

      if (dist > maxDist) {
        dx = (dx / dist) * maxDist;
        dy = (dy / dist) * maxDist;
      }

      const x = applyExpo(dx / maxDist);
      const y = applyExpo(dy / maxDist);

      if (isLeft) {
        setLeftPos({ x: dx, y: dy });
        // Mode 2 Left Stick: up (-y) = climb (+1), down (+y) = descend (-1), right = yaw right (+1)
        onLeftChange(-y, x);
      } else {
        setRightPos({ x: dx, y: dy });
        // Mode 2 Right Stick: up (-y) = pitch forward (+1), right = roll/strafe right (+1)
        onRightChange(-y, x);
      }
    },
    [onLeftChange, onRightChange, rotatedLandscape],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, isLeft: boolean) => {
    if (disabled) return;
    e.stopPropagation();
    try {
      if (navigator.vibrate) navigator.vibrate(15);
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore unsupported capture / vibrate
    }

    const rect = e.currentTarget.getBoundingClientRect();
    if (isLeft) {
      leftPointerId.current = e.pointerId;
    } else {
      rightPointerId.current = e.pointerId;
    }
    updateStick(e.clientX, e.clientY, rect, isLeft);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>, isLeft: boolean) => {
    if (disabled) return;
    if (isLeft && e.pointerId === leftPointerId.current && leftStickRef.current) {
      updateStick(e.clientX, e.clientY, leftStickRef.current.getBoundingClientRect(), true);
    } else if (!isLeft && e.pointerId === rightPointerId.current && rightStickRef.current) {
      updateStick(e.clientX, e.clientY, rightStickRef.current.getBoundingClientRect(), false);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>, isLeft: boolean) => {
    if (isLeft && e.pointerId === leftPointerId.current) {
      leftPointerId.current = null;
      setLeftPos({ x: 0, y: 0 });
      onLeftChange(0, 0);
    } else if (!isLeft && e.pointerId === rightPointerId.current) {
      rightPointerId.current = null;
      setRightPos({ x: 0, y: 0 });
      onRightChange(0, 0);
    }
  };

  if (disabled) return null;

  return (
    <div className="fixed inset-0 pointer-events-none z-20 select-none overflow-hidden">
      {/* Left Joystick: Mode 2 ALT / YAW */}
      <div
        ref={leftStickRef}
        onPointerDown={(e) => handlePointerDown(e, true)}
        onPointerMove={(e) => handlePointerMove(e, true)}
        onPointerUp={(e) => handlePointerUp(e, true)}
        onPointerCancel={(e) => handlePointerUp(e, true)}
        onLostPointerCapture={(e) => handlePointerUp(e, true)}
        className="absolute bottom-2.5 left-2.5 w-[104px] h-[104px] sm:w-[116px] sm:h-[116px] rounded-full bg-black/40 border-2 border-emerald-400/55 pointer-events-auto flex items-center justify-center touch-none cursor-pointer"
      >
        {/* Crosshair guide lines */}
        <div className="absolute inset-x-3.5 top-1/2 h-px bg-emerald-400/20 pointer-events-none" />
        <div className="absolute inset-y-3.5 left-1/2 w-px bg-emerald-400/20 pointer-events-none" />
        <span className="absolute top-1.5 text-[8px] font-mono font-bold tracking-wider text-emerald-300/90 osd-text pointer-events-none">
          ALT / YAW
        </span>
        <div
          className="w-11 h-11 rounded-full bg-emerald-500/85 border-2 border-emerald-200 flex items-center justify-center pointer-events-none"
          style={{ transform: `translate3d(${leftPos.x}px, ${leftPos.y}px, 0)` }}
        >
          <div className="w-2 h-2 rounded-full bg-black/85" />
        </div>
      </div>

      {/* Right Joystick: Mode 2 PITCH / ROLL */}
      <div
        ref={rightStickRef}
        onPointerDown={(e) => handlePointerDown(e, false)}
        onPointerMove={(e) => handlePointerMove(e, false)}
        onPointerUp={(e) => handlePointerUp(e, false)}
        onPointerCancel={(e) => handlePointerUp(e, false)}
        onLostPointerCapture={(e) => handlePointerUp(e, false)}
        className="absolute bottom-2.5 right-2.5 w-[104px] h-[104px] sm:w-[116px] sm:h-[116px] rounded-full bg-black/40 border-2 border-emerald-400/55 pointer-events-auto flex items-center justify-center touch-none cursor-pointer"
      >
        <div className="absolute inset-x-3.5 top-1/2 h-px bg-emerald-400/20 pointer-events-none" />
        <div className="absolute inset-y-3.5 left-1/2 w-px bg-emerald-400/20 pointer-events-none" />
        <span className="absolute top-1.5 text-[8px] font-mono font-bold tracking-wider text-emerald-300/90 osd-text pointer-events-none">
          FWD / ROLL
        </span>
        <div
          className="w-11 h-11 rounded-full bg-emerald-500/85 border-2 border-emerald-200 flex items-center justify-center pointer-events-none"
          style={{ transform: `translate3d(${rightPos.x}px, ${rightPos.y}px, 0)` }}
        >
          <div className="w-2 h-2 rounded-full bg-black/85" />
        </div>
      </div>
    </div>
  );
};

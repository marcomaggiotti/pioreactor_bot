import React from "react";

export const LEFT = "left";
export const RIGHT = "right";

const AUTOSCROLL_EDGE_PX = 80;
const AUTOSCROLL_STEP_PX = 12;

const storageKey = (experiment) => `overviewRightCharts:${experiment}`;

function readRightKeys(experiment) {
  try {
    const keys = JSON.parse(localStorage.getItem(storageKey(experiment)));
    return Array.isArray(keys) ? keys : [];
  } catch (_error) {
    return [];
  }
}

function writeRightKeys(experiment, keys) {
  try {
    localStorage.setItem(storageKey(experiment), JSON.stringify(keys));
  } catch (_error) {
    // Storage is full or blocked. The layout still applies until the page is reloaded.
  }
}

const isSameOrder = (a, b) => a.length === b.length && a.every((key, i) => key === b[i]);

// Where each Overview chart sits, and the gestures that move it.
//
// The order is an experiment preference on the leader, shared by everyone. The column is a
// display choice kept in this browser, since it depends on the size of the screen.
export default function useChartLayout({ chartKeys, experiment, isTwoColumn, save }) {
  const leftRef = React.useRef(null);
  const rightRef = React.useRef(null);
  const saveVersionRef = React.useRef(0);
  const focusAfterMoveRef = React.useRef(null);
  const [pending, setPending] = React.useState(null); // an order not confirmed by the leader yet
  const [right, setRight] = React.useState({ experiment: null, keys: [] });
  const [drag, setDrag] = React.useState(null); // { chartKey, column, index }
  const [error, setError] = React.useState(null);

  const orderedKeys = pending && pending.experiment === experiment ? pending.keys : chartKeys;
  const rightKeys = right.experiment === experiment ? right.keys : readRightKeys(experiment);
  const isRight = (key) => isTwoColumn && rightKeys.includes(key);
  const columns = {
    [LEFT]: orderedKeys.filter((key) => !isRight(key)),
    [RIGHT]: orderedKeys.filter(isRight),
  };

  // `index` counts the other charts in the column, not the one being moved.
  const move = async (chartKey, column, index) => {
    const next = {
      [LEFT]: columns[LEFT].filter((key) => key !== chartKey),
      [RIGHT]: columns[RIGHT].filter((key) => key !== chartKey),
    };
    next[column].splice(index, 0, chartKey);
    setError(null);

    if (isTwoColumn) {
      setRight({ experiment, keys: next[RIGHT] });
      writeRightKeys(experiment, next[RIGHT]);
    }

    const nextOrder = [...next[LEFT], ...next[RIGHT]];
    if (isSameOrder(nextOrder, orderedKeys)) {
      return;
    }

    const version = saveVersionRef.current + 1;
    saveVersionRef.current = version;
    setPending({ experiment, keys: nextOrder });
    try {
      await save(nextOrder);
    } catch (saveError) {
      if (version === saveVersionRef.current) {
        setError(saveError.message);
      }
    } finally {
      if (version === saveVersionRef.current) {
        setPending(null);
      }
    }
  };

  const findTarget = (chartKey, x, y) => {
    const isOverRight = isTwoColumn && rightRef.current && x >= rightRef.current.getBoundingClientRect().left;
    const container = isOverRight ? rightRef.current : leftRef.current;
    const others = [...container.querySelectorAll("[data-chart-key]")].filter(
      (element) => element.dataset.chartKey !== chartKey,
    );
    const index = others.filter((element) => {
      const { top, height } = element.getBoundingClientRect();
      return y > top + height / 2;
    }).length;
    return { chartKey, column: isOverRight ? RIGHT : LEFT, index };
  };

  // Listeners need the latest closures without being re-attached on every render.
  const latestRef = React.useRef(null);
  React.useEffect(() => {
    latestRef.current = { move, findTarget };
  });

  const draggedKey = drag?.chartKey;
  React.useEffect(() => {
    if (!draggedKey) {
      return undefined;
    }
    let pointer = null;
    let frame = null;

    const updateTarget = () => {
      const target = latestRef.current.findTarget(draggedKey, pointer.x, pointer.y);
      setDrag((current) => (
        current && current.column === target.column && current.index === target.index ? current : target
      ));
    };
    const autoscroll = () => {
      if (pointer) {
        const step = pointer.y < AUTOSCROLL_EDGE_PX
          ? -AUTOSCROLL_STEP_PX
          : pointer.y > window.innerHeight - AUTOSCROLL_EDGE_PX ? AUTOSCROLL_STEP_PX : 0;
        if (step) {
          window.scrollBy(0, step);
          updateTarget();
        }
      }
      frame = requestAnimationFrame(autoscroll);
    };
    const onMove = (event) => {
      pointer = { x: event.clientX, y: event.clientY };
      updateTarget();
    };
    const onUp = (event) => {
      setDrag(null);
      // A press without any movement isn't a drag.
      if (pointer) {
        const { column, index } = latestRef.current.findTarget(draggedKey, event.clientX, event.clientY);
        latestRef.current.move(draggedKey, column, index);
      }
    };
    const onCancel = () => setDrag(null);
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        onCancel();
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown);
    frame = requestAnimationFrame(autoscroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [draggedKey]);

  // Moving a chart can remount its handle, which would drop keyboard focus.
  React.useEffect(() => {
    const chartKey = focusAfterMoveRef.current;
    if (!chartKey) {
      return;
    }
    focusAfterMoveRef.current = null;
    [leftRef, rightRef]
      .flatMap((ref) => [...(ref.current?.querySelectorAll("[data-chart-handle]") ?? [])])
      .find((element) => element.dataset.chartHandle === chartKey)
      ?.focus();
  });

  const getHandleProps = (chartKey) => ({
    "data-chart-handle": chartKey,
    onPointerDown: (event) => {
      if (event.button !== 0) {
        return;
      }
      const column = isRight(chartKey) ? RIGHT : LEFT;
      setDrag({ chartKey, column, index: columns[column].indexOf(chartKey) });
    },
    onKeyDown: (event) => {
      const column = isRight(chartKey) ? RIGHT : LEFT;
      const index = columns[column].indexOf(chartKey);
      const target = {
        ArrowUp: index > 0 && [column, index - 1],
        ArrowDown: index < columns[column].length - 1 && [column, index + 1],
        ArrowLeft: column === RIGHT && [LEFT, Math.min(index, columns[LEFT].length)],
        ArrowRight: isTwoColumn && column === LEFT && [RIGHT, Math.min(index, columns[RIGHT].length)],
      }[event.key];
      if (target === undefined) {
        return;
      }
      event.preventDefault(); // don't also scroll the page
      if (target) {
        focusAfterMoveRef.current = chartKey;
        move(chartKey, ...target);
      }
    },
  });

  return { columns, drag, error, getHandleProps, leftRef, rightRef };
}

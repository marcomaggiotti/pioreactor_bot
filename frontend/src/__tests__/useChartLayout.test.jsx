import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import useChartLayout from "../hooks/useChartLayout";

function Layout(props) {
  const layout = useChartLayout({ experiment: "exp1", isTwoColumn: true, ...props });
  const renderColumn = (column) => layout.columns[column].map((key) => (
    <div key={key} data-chart-key={key}>
      <button {...layout.getHandleProps(key)}>{key}</button>
    </div>
  ));
  return (
    <>
      <div data-testid="left" ref={layout.leftRef}>{renderColumn("left")}</div>
      <div data-testid="right" ref={layout.rightRef}>{renderColumn("right")}</div>
      <div data-testid="error">{layout.error}</div>
    </>
  );
}

const keysIn = (column) => (
  [...screen.getByTestId(column).querySelectorAll("button")].map((element) => element.textContent)
);

// Two columns, split at x=500, holding charts that are 100px tall.
function mockGeometry() {
  jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function rect() {
    if (this.dataset.testid === "right") {
      return { left: 500, top: 0, height: 0 };
    }
    return { left: 0, top: [...this.parentElement.children].indexOf(this) * 100, height: 100 };
  });
}

// jsdom has no PointerEvent, so carry the coordinates on a mouse event.
const pointer = (target, type, x, y) => act(() => {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }));
});

describe("useChartLayout", () => {
  let save;

  beforeEach(() => {
    localStorage.clear();
    save = jest.fn(() => Promise.resolve());
    mockGeometry();
  });

  afterEach(() => jest.restoreAllMocks());

  test("dragging within a column saves the new order", async () => {
    render(<Layout chartKeys={["a", "b", "c"]} save={save} />);

    pointer(screen.getByText("a"), "pointerdown", 10, 10);
    pointer(window, "pointermove", 10, 290);
    expect(save).not.toHaveBeenCalled();
    pointer(window, "pointerup", 10, 290);

    expect(save).toHaveBeenCalledWith(["b", "c", "a"]);
    await act(async () => {});
  });

  test("dragging to the other column is remembered for the experiment", async () => {
    const { unmount } = render(<Layout chartKeys={["a", "b", "c"]} save={save} />);

    pointer(screen.getByText("c"), "pointerdown", 10, 210);
    pointer(window, "pointermove", 600, 10);
    pointer(window, "pointerup", 600, 10);

    expect(keysIn("left")).toEqual(["a", "b"]);
    expect(keysIn("right")).toEqual(["c"]);
    expect(save).not.toHaveBeenCalled(); // the order didn't change

    unmount();
    const { rerender } = render(<Layout chartKeys={["a", "b", "c"]} save={save} />);
    expect(keysIn("right")).toEqual(["c"]);

    rerender(<Layout chartKeys={["a", "b", "c"]} save={save} experiment="exp2" />);
    expect(keysIn("right")).toEqual([]);
  });

  test("a click or Escape moves nothing", () => {
    render(<Layout chartKeys={["a", "b"]} save={save} />);

    pointer(screen.getByText("a"), "pointerdown", 10, 10);
    pointer(window, "pointerup", 10, 10);

    pointer(screen.getByText("a"), "pointerdown", 10, 10);
    pointer(window, "pointermove", 600, 190);
    fireEvent.keyDown(window, { key: "Escape" });
    pointer(window, "pointerup", 600, 190);

    expect(keysIn("left")).toEqual(["a", "b"]);
    expect(save).not.toHaveBeenCalled();
  });

  test("arrow keys move a chart and keep focus on its handle", async () => {
    render(<Layout chartKeys={["a", "b"]} save={save} />);

    fireEvent.keyDown(screen.getByText("b"), { key: "ArrowUp" });
    expect(save).toHaveBeenCalledWith(["b", "a"]);
    expect(keysIn("left")).toEqual(["b", "a"]);

    fireEvent.keyDown(screen.getByText("b"), { key: "ArrowRight" });
    expect(keysIn("right")).toEqual(["b"]);
    expect(screen.getByText("b")).toHaveFocus();
    await act(async () => {});
  });

  test("returns to the saved order and reports the problem when saving fails", async () => {
    save.mockRejectedValue(new Error("Could not save"));
    render(<Layout chartKeys={["a", "b"]} save={save} />);

    fireEvent.keyDown(screen.getByText("a"), { key: "ArrowDown" });
    expect(keysIn("left")).toEqual(["b", "a"]);

    await waitFor(() => expect(screen.getByTestId("error")).toHaveTextContent("Could not save"));
    expect(keysIn("left")).toEqual(["a", "b"]);
  });

  test("renders while the experiment is still loading", () => {
    // Bypasses the default in Layout, which would replace undefined.
    function LoadingLayout() {
      return useChartLayout({ chartKeys: [], experiment: undefined, isTwoColumn: true, save }).columns.left.length;
    }
    expect(render(<LoadingLayout />).container).toHaveTextContent("0");
  });

  test("a narrow screen shows every chart in one column", () => {
    localStorage.setItem("overviewRightCharts:exp1", JSON.stringify(["a"]));
    render(<Layout chartKeys={["a", "b"]} save={save} isTwoColumn={false} />);

    expect(keysIn("left")).toEqual(["a", "b"]);
    expect(keysIn("right")).toEqual([]);
  });
});

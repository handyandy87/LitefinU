// LitefinU's touches on the Mac, through PageGestures with gestureOptions against a stand-in for
// the View: whether the pointer is over the page after each touch, and what a drag does. make
// touch-test runs it.

#include "Touch.h"

#include <cstdio>

using namespace App;
using Kind = Present::GamePadEvent::Kind;
using Pointer = Biscotti::Pointer;

static int failures = 0;

#define CHECK(condition)                                                          \
    do {                                                                          \
        if (!(condition)) {                                                       \
            std::printf("%s:%d: failed: %s\n", __FILE__, __LINE__, #condition);   \
            ++failures;                                                           \
        }                                                                         \
    } while (0)

// What the page would see: whether the pointer is over it, the presses, and the scrolls.
struct StandInView {
    bool over { false };
    unsigned leaves { 0 };
    unsigned presses { 0 };
    unsigned moves { 0 };
    int scrolled { 0 };
    bool raw { false };

    bool pointer(Pointer pointer, int, int)
    {
        if (pointer == Pointer::Leave) {
            over = false;
            ++leaves;
        } else
            over = true;
        presses += pointer == Pointer::Down;
        moves += pointer == Pointer::Move;
        return true;
    }
    bool scroll(int, int dy)
    {
        scrolled += dy;
        return true;
    }
    bool scroll(int, int dy, const Biscotti::ScrollAt&)
    {
        scrolled += dy;
        return true;
    }
    bool wantsRawPointer(int, int) { return raw; }
};

struct Box {
    int x;
    int y;
    int width;
    int height;
};

static Present::GamePadEvent touch(Kind kind, int y, double ms)
{
    Present::GamePadEvent event;
    event.kind = kind;
    event.x = 400;
    event.y = y;
    event.time = static_cast<int64_t>(ms * 1000);
    return event;
}

// A finger down at 300, to y over ms, and lifted, on a page shown full size.
static void run(StandInView& view, int toY, double ms)
{
    Present::PageGestures<StandInView> gestures({ }, 1000, gestureOptions<StandInView>());
    Box shown { 0, 0, 854, 480 };
    gestures.apply(touch(Kind::TouchDown, 300, 0), view, shown, 854, 480);
    for (int i = 1; i <= 10; ++i)
        gestures.apply(touch(Kind::TouchMove, 300 + (toY - 300) * i / 10, ms * i / 10), view, shown, 854, 480);
    gestures.apply(touch(Kind::TouchUp, toY, ms + 10), view, shown, 854, 480);
}

int main()
{
    // A tap presses and releases and the pointer is gone after it.
    StandInView tap;
    run(tap, 300, 80);
    CHECK(tap.presses == 1 && tap.leaves == 1 && !tap.over && tap.scrolled == 0);

    // A drag up the screen scrolls the page down, and the page sees no mouse at all, so nothing
    // under the finger opens or gets selected.
    StandInView drag;
    run(drag, 100, 400);
    CHECK(drag.presses == 0 && drag.moves == 0 && !drag.over);
    CHECK(drag.scrolled > 150);

    // An element that wants the mouse gets the drag as before, and the leave after.
    StandInView raw;
    raw.raw = true;
    run(raw, 100, 400);
    CHECK(raw.presses == 1 && raw.moves == 10 && raw.leaves == 1 && !raw.over && raw.scrolled == 0);

    if (failures) {
        std::printf("touch-test: %d failed\n", failures);
        return 1;
    }
    std::printf("touch-test: all passed\n");
    return 0;
}

// OwnLoads on the Mac: which main-frame load starts the app makes again with the overrides. make
// reload-test runs it.

#include "OwnLoads.h"

#include <cstdio>

using App::OwnLoads;

static int failures = 0;

#define CHECK(condition)                                                          \
    do {                                                                          \
        if (!(condition)) {                                                       \
            std::printf("%s:%d: failed: %s\n", __FILE__, __LINE__, #condition);   \
            ++failures;                                                           \
        }                                                                         \
    } while (0)

int main()
{
    // The start load, then Litefin's hard reload a minute later.
    OwnLoads loads;
    loads.own(0);
    CHECK(!loads.started(5));
    CHECK(loads.started(60000));

    // The redo is the app's own, so it doesn't count again.
    loads.own(60010);
    CHECK(!loads.started(60020));

    // A second start right after the app's own load stays with it.
    loads.own(70000);
    CHECK(!loads.started(70001));
    CHECK(!loads.started(70002));
    CHECK(loads.started(70000 + OwnLoads::kSettleMs));

    // The error page is the app's load too, and its Try again is the page's.
    loads.own(80000);
    CHECK(!loads.started(80001));
    CHECK(loads.started(95000));

    // The error page knows its Try again, even a tap right after the page showed.
    loads.own(90000);
    CHECK(!loads.started(90001));
    CHECK(loads.started(90500, true));

    // Two loads of the app's own back to back, the error page and then the start page, with a third
    // start close behind them.
    loads.own(100000);
    loads.own(100001);
    CHECK(!loads.started(100002));
    CHECK(!loads.started(100003));
    CHECK(!loads.started(100004));

    if (failures) {
        std::printf("own-loads-test: %d failed\n", failures);
        return 1;
    }
    std::printf("own-loads-test: ok\n");
    return 0;
}

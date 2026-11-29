// What a GamePad touch does to the page. A drag scrolls the page under the finger and a tap is a
// press and a release where it went down. The finger is a mouse only while it's down, so after each
// lift the page gets a leave and what the touch hovered lets go. Without it Litefin's sidebar,
// which opens on mouseenter and closes on mouseleave, stays open after a tap.

#pragma once

#include "PageGestures.h"

namespace App {

template<typename View>
typename Present::PageGestures<View>::Options gestureOptions()
{
    typename Present::PageGestures<View>::Options options;
    options.leaveAfterUp = true;
    return options;
}

} // namespace App

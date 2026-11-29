// The GamePad's buttons as the keys Litefin reads, as rows over the framework's default table.
// Litefin installs its Tizen key handler on every browser that isn't webOS, ours included, and that
// handler goes by keyCode alone, so each button sends the code Litefin's handler has for what the
// button should do. A key the engine has no code for goes to the page as a script event.
//
// The default already has the D-pad as arrows, A as Enter, B as Escape (Litefin takes 27 and 8 as
// back too, outside text fields), - as Info (457), X and Y as red and green (403, 404) and the stick
// presses as yellow and blue (405, 406), which run whatever Litefin's remote button settings give
// them.

#pragma once

#include "GamePadControls.h"

#include <vector>

namespace App {

inline void useLitefinControls(Present::GamePadControls& controls)
{
    using namespace Present::PadButton;
    using Present::ButtonRow;
    using Present::findPadKey;
    controls.overrideRows({
        // The engine's MediaPlayPause sends 415, which Litefin reads as play only.
        ButtonRow { Plus, "Plus", { "MediaPlayPause", 10252 }, false },
        ButtonRow { L, "L", findPadKey("MediaRewind"), false },
        ButtonRow { R, "R", findPadKey("MediaFastForward"), false },
        // Channel down and up, which Litefin takes as the previous and next item in the player. The
        // overrides make them the top and bottom of the screen everywhere else.
        ButtonRow { ZL, "ZL", findPadKey("ChannelDown"), false },
        ButtonRow { ZR, "ZR", findPadKey("ChannelUp"), false },
    });
    // Litefin's focus is its own, so the left stick moves it like the D-pad, and the right stick's
    // PageUp and PageDown move it a screen at a time.
    controls.setStick(true, Present::StickUse::Arrows);
    controls.setStick(false, Present::StickUse::PageKeys);
}

} // namespace App

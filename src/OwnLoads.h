#pragma once

namespace App {

// Tells the app's own main-frame loads from the ones the page starts. The overrides only go in
// through the app's start load, so a load the page starts itself, Litefin's hard reload or the
// error page's Try again, gets made again through it. A page start within kSettleMs of the app's
// own load counts as part of that load, so a load that reports two starts can't loop.
class OwnLoads {
public:
    static constexpr double kSettleMs = 2000;

    // The app is about to load a page itself, at now ms.
    void own(double now)
    {
        ++m_pending;
        m_ownAt = now;
    }

    // The view's loadStarted at now ms. True when the page started the load. pageRetry is set when
    // the error page already knows it is a Try again, which counts even inside the settle time.
    bool started(double now, bool pageRetry = false)
    {
        if (m_pending) {
            --m_pending;
            return false;
        }
        if (pageRetry)
            return true;
        return now - m_ownAt >= kSettleMs;
    }

private:
    unsigned m_pending { 0 };
    double m_ownAt { -kSettleMs };
};

}

// The page error rule shared by the test files: any page error fails the check, except the one
// listed below. Each file prints how many it allowed when it ends.
const ALLOWED = [
    // Litefin's details page reveals its columns in a requestAnimationFrame callback. If the page was
    // torn down first (a route change while the item loads), this.$() finds nothing and the callback
    // throws. A slow runner hits it more often. It is Litefin's own race, not an override's.
    /^null is not an object \(evaluating 'this\.\$\("\.details-info-col"\)\.classList'\)/
];
let allowed = 0;

export function onPageError(check, label = '') {
    return (e) => {
        if (ALLOWED.some((re) => re.test(e.message))) {
            allowed++;
            return;
        }
        check(label + 'no page error', false, e.message.slice(0, 160));
    };
}

export function reportAllowedErrors() {
    console.log('page errors allowed (details-info-col teardown race): ' + allowed);
}

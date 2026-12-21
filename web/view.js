// web/view.js
// Choose the studio's opening view before the empty project menu can flash.
{
  const query = new URLSearchParams(location.search)
  if (!query.has('blank') && !query.has('collection')) {
    document.documentElement.dataset.opening = 'night-shift'
  }
}

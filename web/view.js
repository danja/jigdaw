// web/view.js
// Choose the studio's opening view before the empty project menu can flash.
{
  const query = new URLSearchParams(location.search)
  const { dataset } = document.documentElement
  const song = query.get('song')
  if (query.has('blank')) {
    // An empty project was asked for.
  } else if (song !== null) {
    // ?song=<name> opens web/songs/<name>.ttl, as a link to a piece. A name and never an address, so a link cannot make the page
    // open a file from anywhere else. web/app.js says so when the name is no good.
    dataset.opening = song
    dataset.openingFrom = 'songs'
  } else if (!query.has('collection')) {
    dataset.opening = 'night-shift'
    dataset.openingFrom = 'presets'
  }
}

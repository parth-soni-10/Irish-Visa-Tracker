if ('serviceWorker' in navigator) {
  var refreshing = false;
  var hadController = Boolean(navigator.serviceWorker.controller);

  // A new worker takes control immediately. Reload once so an already-open
  // page does not keep running the old deployment's scripts.
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (!hadController || refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  // This file is loaded in the deferred bundle, which can run after the load
  // event. Register immediately in that case instead of waiting forever.
  function registerWorker() {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .then(function (registration) { return registration.update(); })
      .catch(function () {});
  }
  if (document.readyState === 'complete') registerWorker();
  else window.addEventListener('load', registerWorker, { once: true });
}

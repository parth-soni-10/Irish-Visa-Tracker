(function() {
        function trackEvent(event, source) {
          try {
            if (typeof window.__IVT_TRACK__ === 'function') window.__IVT_TRACK__(event, source || 'push_save');
          } catch (error) { /* analytics must never block push */ }
        }
        function urlBase64ToUint8Array(base64String) {
          var padding = '='.repeat((4 - base64String.length % 4) % 4);
          var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
          var rawData = window.atob(base64);
          var outputArray = new Uint8Array(rawData.length);
          for (var i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
          return outputArray;
        }
        function arrayBufferToBase64(buffer) {
          if (!buffer) return '';
          var bytes = new Uint8Array(buffer);
          var binary = '';
          for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
          return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        }
        async function getVapidKey() {
          if (window.__vapidPublicKey) return window.__vapidPublicKey;
          var response = await fetch('/api/config', { headers: { Accept: 'application/json' } });
          var config = response.ok ? await response.json() : null;
          if (config && config.vapid_public_key) window.__vapidPublicKey = config.vapid_public_key;
          return window.__vapidPublicKey || '';
        }
        window.enablePushNotifications = async function(appNumber, embassy) {
          if (!appNumber) return { ok: false, error: 'Add a watch first.' };
          if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
            return { ok: false, error: 'This browser does not support Web Push.' };
          }
          var failureTracked = false;
          function fail(message) {
            if (!failureTracked) {
              failureTracked = true;
              trackEvent('push_subscription_failed');
            }
            return { ok: false, error: message || 'Could not enable browser notifications.' };
          }
          try {
            var permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
            if (permission !== 'granted') {
              trackEvent('push_permission_denied');
              return { ok: false, error: 'Notifications are blocked for this site. Open the browser site settings (the lock icon in the address bar), allow notifications for this site, then try again.' };
            }
            trackEvent('push_permission_granted');
            var key = await getVapidKey();
            if (!key) return fail('Push is not configured on this deployment.');
            var registration = await navigator.serviceWorker.ready;
            var subscription = await registration.pushManager.getSubscription();
            if (!subscription) {
              subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(key)
              });
            }
            var response = await fetch('/api/push/subscribe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                subscription: {
                  endpoint: subscription.endpoint,
                  keys: {
                    p256dh: arrayBufferToBase64(subscription.getKey('p256dh')),
                    auth: arrayBufferToBase64(subscription.getKey('auth'))
                  }
                },
                application_number: appNumber,
                embassy: embassy || 'new-delhi'
              })
            });
            var data = await response.json().catch(function() { return {}; });
            if (!response.ok) return fail(data.error || 'Could not save this browser subscription.');
            trackEvent('push_subscribed');
            return { ok: true, error: '' };
          } catch (error) {
            return fail(error.message);
          }
        };
        window.disablePushNotifications = async function(appNumber, embassy) {
          if (!appNumber || !('serviceWorker' in navigator) || !('PushManager' in window)) {
            return { ok: true };
          }
          try {
            var registration = await navigator.serviceWorker.ready;
            var subscription = await registration.pushManager.getSubscription();
            if (!subscription) return { ok: true };
            var url = '/api/push/unsubscribe?endpoint=' + encodeURIComponent(subscription.endpoint) +
              '&application_number=' + encodeURIComponent(appNumber) +
              '&embassy=' + encodeURIComponent(embassy || 'new-delhi');
            var response = await fetch(url, { headers: { Accept: 'application/json' } });
            var data = await response.json().catch(function() { return {}; });
            return { ok: response.ok, error: data.error || '' };
          } catch (error) {
            return { ok: false, error: error.message || 'Could not update browser notifications.' };
          }
        };
        fetch('/api/config', { headers: { Accept: 'application/json' } })
          .then(function(response) { return response.ok ? response.json() : null; })
          .then(function(config) {
            if (config && config.vapid_public_key) window.__vapidPublicKey = config.vapid_public_key;
          })
          .catch(function() { /* push is optional */ });
      })();
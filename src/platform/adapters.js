// Hybrid-ready adapter helpers for storage, printing, and JSON file export/import
export const platformAdapters = {
  isNativePlatform() {
    try {
      if (typeof window !== 'undefined' && window.Capacitor) {
        if (typeof window.Capacitor.isNativePlatform === 'function') {
          return !!window.Capacitor.isNativePlatform();
        }
        return !!(window.Capacitor.platform && window.Capacitor.platform !== 'web');
      }
    } catch (err) {
      console.warn('Native platform check failed:', err);
    }
    return false;
  },
  getNativeFileSystem() {
    try {
      if (typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Filesystem) {
        return window.Capacitor.Plugins.Filesystem;
      }
    } catch (err) {
      console.warn('Native Filesystem check failed:', err);
    }
    return null;
  },
  getNativeShare() {
    try {
      if (typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Share) {
        return window.Capacitor.Plugins.Share;
      }
    } catch (err) {
      console.warn('Native Share check failed:', err);
    }
    return null;
  },
  getNativeFilePicker() {
    try {
      if (typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.FilePicker) {
        return window.Capacitor.Plugins.FilePicker;
      }
    } catch (err) {
      console.warn('Native FilePicker check failed:', err);
    }
    return null;
  },
  getNativePrinter() {
    try {
      if (typeof window !== 'undefined') {
        if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Printer) {
          return window.Capacitor.Plugins.Printer;
        }
        if (window.cordova && window.cordova.plugins && window.cordova.plugins.printer) {
          return window.cordova.plugins.printer;
        }
      }
    } catch (err) {
      console.warn('Native Printer check failed:', err);
    }
    return null;
  },
  async exportJsonNativeOrWeb(filename, jsonStr) {
    const fs = platformAdapters.getNativeFileSystem();
    const share = platformAdapters.getNativeShare();
    if (fs && typeof fs.writeFile === 'function') {
      try {
        const writeResult = await fs.writeFile({
          path: filename,
          data: jsonStr,
          directory: 'DOCUMENTS',
          encoding: 'utf8'
        });
        if (share && typeof share.share === 'function' && writeResult && writeResult.uri) {
          await share.share({
            title: filename,
            url: writeResult.uri
          });
        }
        return true;
      } catch (err) {
        console.warn('Native export failed, falling back to browser download:', err);
      }
    }
    return platformAdapters.exportJson(filename, jsonStr);
  },
  getNativePreferences() {
    try {
      if (typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins) {
        return window.Capacitor.Plugins.Preferences || window.Capacitor.Plugins.Storage || null;
      }
    } catch (err) {
      console.warn('Native Preferences check failed:', err);
    }
    return null;
  },
  getNativeApp() {
    try {
      if (typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
        return window.Capacitor.Plugins.App;
      }
    } catch (err) {
      console.warn('Native App plugin check failed:', err);
    }
    return null;
  },
  storage: {
    getItem(key) {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          return window.localStorage.getItem(key);
        }
      } catch (err) {
        console.warn('Storage read failed:', err);
      }
      return null;
    },
    setItem(key, value) {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(key, value);
          return true;
        }
      } catch (err) {
        console.warn('Storage write failed:', err);
      }
      return false;
    },
    async getItemAsync(key) {
      const prefs = platformAdapters.getNativePreferences();
      if (prefs && typeof prefs.get === 'function') {
        try {
          const result = await prefs.get({ key });
          if (result && typeof result.value === 'string') {
            return result.value;
          }
        } catch (err) {
          console.warn('Native Preferences read failed, falling back to localStorage:', err);
        }
      }
      return platformAdapters.storage.getItem(key);
    },
    async setItemAsync(key, value) {
      let wrote = false;
      const prefs = platformAdapters.getNativePreferences();
      if (prefs && typeof prefs.set === 'function') {
        try {
          await prefs.set({ key, value: String(value) });
          wrote = true;
        } catch (err) {
          console.warn('Native Preferences write failed, falling back to localStorage:', err);
        }
      }
      const webWrote = platformAdapters.storage.setItem(key, value);
      return wrote || webWrote;
    },
    async removeItemAsync(key) {
      const prefs = platformAdapters.getNativePreferences();
      if (prefs && typeof prefs.remove === 'function') {
        try {
          await prefs.remove({ key });
        } catch (err) {
          console.warn('Native Preferences remove failed:', err);
        }
      }
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.removeItem(key);
        }
      } catch (err) {
        console.warn('Storage remove failed:', err);
      }
    }
  },
  async importJsonNativeOrWeb(fileInputEl) {
    const nativePicker = platformAdapters.getNativeFilePicker();
    if (nativePicker && typeof nativePicker.pickFiles === 'function') {
      try {
        const result = await nativePicker.pickFiles({
          types: ['application/json'],
          readData: true,
          multiple: false
        });
        const pickedFile = result && Array.isArray(result.files) ? result.files[0] : null;
        if (!pickedFile) return { cancelled: true };

        if (pickedFile.blob && typeof pickedFile.blob.text === 'function') {
          const txt = await pickedFile.blob.text();
          return { parsed: JSON.parse(txt) };
        }
        if (typeof pickedFile.content === 'string') {
          return { parsed: JSON.parse(pickedFile.content) };
        }
        if (typeof pickedFile.data === 'string') {
          const decoded = typeof atob === 'function' ? atob(pickedFile.data) : pickedFile.data;
          return { parsed: JSON.parse(decoded) };
        }
        if (pickedFile.path) {
          const fs = platformAdapters.getNativeFileSystem();
          if (fs && typeof fs.readFile === 'function') {
            const fileData = await fs.readFile({ path: pickedFile.path, encoding: 'utf8' });
            if (fileData && typeof fileData.data === 'string') {
              return { parsed: JSON.parse(fileData.data) };
            }
          }
        }
        return { error: new Error('Unsupported native file payload') };
      } catch (err) {
        return { error: err };
      }
    }

    if (fileInputEl) {
      fileInputEl.value = '';
      fileInputEl.click();
      return { delegatedToInput: true };
    }
    return { error: new Error('File input element unavailable') };
  },
  async printView(options = {}) {
    const title = options.title || (typeof document !== 'undefined' ? document.title : 'Schedule');
    const printer = platformAdapters.getNativePrinter();

    if (printer && typeof printer.print === 'function') {
      try {
        const sectionEl = typeof document !== 'undefined' ? document.getElementById(options.sectionId || 'scheduleSection') : null;
        const contentHtml = sectionEl ? sectionEl.outerHTML : document.body.innerHTML;
        await printer.print({ name: title, content: contentHtml });
        return { ok: true, mode: 'native-printer' };
      } catch (err) {
        console.warn('Native print plugin failed, trying fallback:', err);
      }
    }

    if (platformAdapters.isNativePlatform()) {
      const fs = platformAdapters.getNativeFileSystem();
      const share = platformAdapters.getNativeShare();
      const sectionEl = typeof document !== 'undefined' ? document.getElementById(options.sectionId || 'scheduleSection') : null;
      if (fs && typeof fs.writeFile === 'function' && share && typeof share.share === 'function' && sectionEl) {
        try {
          const styleTags = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
            .map(el => el.outerHTML)
            .join('\n');
          const htmlDoc = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${title}</title>${styleTags}</head><body>${sectionEl.outerHTML}</body></html>`;
          const writeResult = await fs.writeFile({
            path: 'schedule-print.html',
            data: htmlDoc,
            directory: 'CACHE',
            encoding: 'utf8'
          });
          if (writeResult && writeResult.uri) {
            await share.share({
              title,
              url: writeResult.uri
            });
            return { ok: true, mode: 'native-share' };
          }
        } catch (err) {
          console.warn('Native HTML print/share fallback failed:', err);
        }
      }
    }

    try {
      if (typeof window !== 'undefined' && typeof window.print === 'function') {
        window.print();
        return { ok: true, mode: 'web-print' };
      }
    } catch (err) {
      console.warn('Print trigger failed:', err);
    }
    return { ok: false };
  },
  exportJson(filename, jsonStr) {
    try {
      if (typeof document === 'undefined' || typeof Blob === 'undefined') return false;
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    } catch (err) {
      console.warn('JSON export failed:', err);
      return false;
    }
  },
  readJsonFile(file, onSuccess, onError) {
    if (!file || typeof FileReader === 'undefined') {
      if (typeof onError === 'function') onError(new Error('FileReader unavailable'));
      return;
    }
    const reader = new FileReader();
    reader.onload = function (e) {
      try {
        const parsed = JSON.parse(e.target.result);
        if (typeof onSuccess === 'function') onSuccess(parsed);
      } catch (err) {
        if (typeof onError === 'function') onError(err);
      }
    };
    reader.onerror = function (err) {
      if (typeof onError === 'function') onError(err);
    };
    reader.readAsText(file);
  }
};

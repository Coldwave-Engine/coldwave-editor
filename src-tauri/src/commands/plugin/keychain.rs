use super::secret_cache;

/// Plugin secrets in the login keychain (service `com.joydle.coldwave.plugin.<id>`).
pub(super) struct KeychainSecrets {
    cache: secret_cache::SecretCache,
}

impl Default for KeychainSecrets {
    fn default() -> Self {
        Self {
            cache: secret_cache::SecretCache::new(
                dirs::cache_dir().map(|root| root.join("com.joydle.coldwave").join("plugin-secret-revisions")),
                std::time::Duration::from_secs(300),
            ),
        }
    }
}

impl ide_host::plugins::SecretStore for KeychainSecrets {
    fn get(&self, plugin: &str, name: &str) -> Option<String> {
        let service = Self::service(plugin);
        self.cache.get(&Self::key(&service, name), || {
            let bytes = security_framework::passwords::get_generic_password(&service, name).ok()?;
            String::from_utf8(bytes).ok()
        })
    }

    fn has(&self, plugin: &str, name: &str) -> bool {
        let service = Self::service(plugin);
        if self.cache.peek_cached(&Self::key(&service, name)) {
            return true;
        }
        // Query item attributes only (`load_attributes = true`, `load_data = false`) so
        // checking whether a plugin secret exists never triggers a macOS Keychain password dialog.
        security_framework::item::ItemSearchOptions::new()
            .class(security_framework::item::ItemClass::generic_password())
            .service(&service)
            .account(name)
            .load_attributes(true)
            .search()
            .is_ok_and(|items| !items.is_empty())
    }

    fn set(&self, plugin: &str, name: &str, value: Option<&str>) -> Result<(), String> {
        let service = Self::service(plugin);
        self.cache
            .set(&Self::key(&service, name), || match value {
                Some(v) => security_framework::passwords::set_generic_password(&service, name, v.as_bytes()),
                None => match security_framework::passwords::delete_generic_password(&service, name) {
                    // Deleting what isn't there is fine.
                    Err(e) if e.code() == -25300 => Ok(()),
                    other => other,
                },
            })
            .map_err(|e| e.to_string())
    }
}

impl KeychainSecrets {
    fn key(service: &str, name: &str) -> String {
        blake3::hash(format!("{service}\0{name}").as_bytes()).to_hex().to_string()
    }
    fn service(plugin: &str) -> String {
        format!("com.joydle.coldwave.plugin.{plugin}")
    }
}

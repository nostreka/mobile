Pod::Spec.new do |s|
  s.name = 'NostrekaCrypto'
  s.version = '1.0.0'
  s.summary = 'Native WebCrypto primitives for Nostreka Connect on Hermes.'
  s.description = 'Provides CryptoKit and CommonCrypto backed SHA-256, PBKDF2-HMAC-SHA256, HKDF-SHA256, AES-GCM, and ECDH P-256 off the JS thread.'
  s.author = 'Nostreka'
  s.homepage = 'https://nostreka.org'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end

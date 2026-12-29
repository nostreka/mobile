Pod::Spec.new do |s|
  s.name = 'NostrekaDirectTcp'
  s.version = '1.0.0'
  s.summary = 'Native TCP client sockets for Nostreka direct LAN and tailnet connections.'
  s.description = 'Provides Network.framework TCP sockets with iOS Local Network permission denial detection.'
  s.author = 'Nostreka'
  s.homepage = 'https://nostreka.org'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end

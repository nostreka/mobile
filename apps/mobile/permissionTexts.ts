import type { ExpoConfig } from "expo/config";

/**
 * Why the app asks, as iOS shows it in a permission prompt. The system reads these before any of our
 * code runs, so they can't come from the app's catalogs. A key missing here appears in English.
 */
export const permissionTexts = {
  NSMicrophoneUsageDescription:
    "Allow Nostreka AI to use your microphone for voice input and video recording.",
  NSCameraUsageDescription:
    "Allow Nostreka AI to use your camera to scan pairing QR codes and capture photos and videos to attach.",
  NSPhotoLibraryAddUsageDescription:
    "Allow Nostreka AI to save images and videos to your photo library.",
  NSLocalNetworkUsageDescription:
    "Allow Nostreka AI to connect to Nostreka AI servers on your local network or tailnet.",
  NSFaceIDUsageDescription: "Allow Nostreka AI to access your Face ID biometric data.",
};

/** Keys are iOS language folders, so Simplified Chinese is `zh-Hans` here and `zh` in the catalogs. */
const translations: Record<string, typeof permissionTexts> = {
  // Without its own folder, English loses to the next language on the person's list.
  en: permissionTexts,
  de: {
    NSMicrophoneUsageDescription:
      "Erlaube Nostreka AI, dein Mikrofon für Spracheingaben und Videoaufnahmen zu verwenden.",
    NSCameraUsageDescription:
      "Erlaube Nostreka AI, deine Kamera zu verwenden, um QR-Codes zum Koppeln zu scannen und Fotos und Videos zum Anhängen aufzunehmen.",
    NSPhotoLibraryAddUsageDescription:
      "Erlaube Nostreka AI, Bilder und Videos in deiner Fotomediathek zu speichern.",
    NSLocalNetworkUsageDescription:
      "Erlaube Nostreka AI, sich mit Nostreka-AI-Servern in deinem lokalen Netzwerk oder Tailnet zu verbinden.",
    NSFaceIDUsageDescription: "Erlaube Nostreka AI, auf deine Face-ID-Daten zuzugreifen.",
  },
  es: {
    NSMicrophoneUsageDescription:
      "Permite que Nostreka AI use el micrófono para la entrada de voz y la grabación de vídeo.",
    NSCameraUsageDescription:
      "Permite que Nostreka AI use la cámara para escanear códigos QR de emparejamiento y hacer fotos y vídeos para adjuntar.",
    NSPhotoLibraryAddUsageDescription:
      "Permite que Nostreka AI guarde imágenes y vídeos en tu fototeca.",
    NSLocalNetworkUsageDescription:
      "Permite que Nostreka AI se conecte a servidores de Nostreka AI en tu red local o tailnet.",
    NSFaceIDUsageDescription: "Permite que Nostreka AI acceda a tus datos biométricos de Face ID.",
  },
  fr: {
    NSMicrophoneUsageDescription:
      "Autorisez Nostreka AI à utiliser votre micro pour la saisie vocale et l’enregistrement vidéo.",
    NSCameraUsageDescription:
      "Autorisez Nostreka AI à utiliser votre appareil photo pour scanner les codes QR d’association et prendre des photos et vidéos à joindre.",
    NSPhotoLibraryAddUsageDescription:
      "Autorisez Nostreka AI à enregistrer des images et des vidéos dans votre photothèque.",
    NSLocalNetworkUsageDescription:
      "Autorisez Nostreka AI à se connecter aux serveurs Nostreka AI de votre réseau local ou tailnet.",
    NSFaceIDUsageDescription: "Autorisez Nostreka AI à accéder à vos données biométriques Face ID.",
  },
  ja: {
    NSMicrophoneUsageDescription:
      "音声入力とビデオ録画のために、Nostreka AI によるマイクの使用を許可してください。",
    NSCameraUsageDescription:
      "ペアリング用 QR コードの読み取りと、添付する写真やビデオの撮影のために、Nostreka AI によるカメラの使用を許可してください。",
    NSPhotoLibraryAddUsageDescription:
      "Nostreka AI が画像とビデオを写真ライブラリに保存することを許可してください。",
    NSLocalNetworkUsageDescription:
      "Nostreka AI がローカルネットワークまたは tailnet 上の Nostreka AI サーバーに接続することを許可してください。",
    NSFaceIDUsageDescription:
      "Nostreka AI が Face ID の生体認証データにアクセスすることを許可してください。",
  },
  ko: {
    NSMicrophoneUsageDescription:
      "음성 입력과 동영상 녹화를 위해 Nostreka AI가 마이크를 사용하도록 허용하세요.",
    NSCameraUsageDescription:
      "페어링 QR 코드를 스캔하고 첨부할 사진과 동영상을 촬영하기 위해 Nostreka AI가 카메라를 사용하도록 허용하세요.",
    NSPhotoLibraryAddUsageDescription:
      "Nostreka AI가 이미지와 동영상을 사진 보관함에 저장하도록 허용하세요.",
    NSLocalNetworkUsageDescription:
      "Nostreka AI가 로컬 네트워크 또는 tailnet의 Nostreka AI 서버에 연결하도록 허용하세요.",
    NSFaceIDUsageDescription: "Nostreka AI가 Face ID 생체 인식 데이터에 접근하도록 허용하세요.",
  },
  pl: {
    NSMicrophoneUsageDescription:
      "Pozwól Nostreka AI używać mikrofonu do wprowadzania głosowego i nagrywania filmów.",
    NSCameraUsageDescription:
      "Pozwól Nostreka AI używać aparatu do skanowania kodów QR przy parowaniu oraz robienia zdjęć i filmów do załączenia.",
    NSPhotoLibraryAddUsageDescription:
      "Pozwól Nostreka AI zapisywać obrazy i filmy w Twojej bibliotece zdjęć.",
    NSLocalNetworkUsageDescription:
      "Pozwól Nostreka AI łączyć się z serwerami Nostreka AI w Twojej sieci lokalnej lub tailnecie.",
    NSFaceIDUsageDescription: "Pozwól Nostreka AI korzystać z danych biometrycznych Face ID.",
  },
  "pt-BR": {
    NSMicrophoneUsageDescription:
      "Permita que o Nostreka AI use o microfone para entrada de voz e gravação de vídeo.",
    NSCameraUsageDescription:
      "Permita que o Nostreka AI use a câmera para escanear códigos QR de pareamento e capturar fotos e vídeos para anexar.",
    NSPhotoLibraryAddUsageDescription:
      "Permita que o Nostreka AI salve imagens e vídeos na sua fototeca.",
    NSLocalNetworkUsageDescription:
      "Permita que o Nostreka AI se conecte a servidores do Nostreka AI na sua rede local ou tailnet.",
    NSFaceIDUsageDescription: "Permita que o Nostreka AI acesse seus dados biométricos do Face ID.",
  },
  ru: {
    NSMicrophoneUsageDescription:
      "Разрешите Nostreka AI использовать микрофон для голосового ввода и записи видео.",
    NSCameraUsageDescription:
      "Разрешите Nostreka AI использовать камеру, чтобы сканировать QR-коды для сопряжения и снимать фото и видео для вложений.",
    NSPhotoLibraryAddUsageDescription:
      "Разрешите Nostreka AI сохранять изображения и видео в вашу медиатеку.",
    NSLocalNetworkUsageDescription:
      "Разрешите Nostreka AI подключаться к серверам Nostreka AI в вашей локальной сети или tailnet.",
    NSFaceIDUsageDescription: "Разрешите Nostreka AI доступ к биометрическим данным Face ID.",
  },
  sv: {
    NSMicrophoneUsageDescription:
      "Tillåt Nostreka AI att använda mikrofonen för röstinmatning och videoinspelning.",
    NSCameraUsageDescription:
      "Tillåt Nostreka AI att använda kameran för att skanna QR-koder för parkoppling och ta bilder och videor att bifoga.",
    NSPhotoLibraryAddUsageDescription:
      "Tillåt Nostreka AI att spara bilder och videor i ditt bildbibliotek.",
    NSLocalNetworkUsageDescription:
      "Tillåt Nostreka AI att ansluta till Nostreka AI-servrar i ditt lokala nätverk eller tailnet.",
    NSFaceIDUsageDescription: "Tillåt Nostreka AI att komma åt dina biometriska Face ID-data.",
  },
  "zh-Hans": {
    NSMicrophoneUsageDescription: "允许 Nostreka AI 使用麦克风进行语音输入和视频录制。",
    NSCameraUsageDescription: "允许 Nostreka AI 使用相机扫描配对二维码，并拍摄要附加的照片和视频。",
    NSPhotoLibraryAddUsageDescription: "允许 Nostreka AI 将图片和视频保存到你的照片图库。",
    NSLocalNetworkUsageDescription:
      "允许 Nostreka AI 连接到你的本地网络或 tailnet 上的 Nostreka AI 服务器。",
    NSFaceIDUsageDescription: "允许 Nostreka AI 访问你的面容 ID 生物识别数据。",
  },
};

export const permissionLocales: ExpoConfig["locales"] = Object.fromEntries(
  Object.entries(translations).map(([locale, ios]) => [locale, { ios }]),
);

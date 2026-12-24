/// The Protomaps streets under every map, drawn for a phone on the move.
///
/// `vector_map_tiles` reads and draws the tiles. Its own layer waits for ever on a silent request, does not ask again
/// for a tile that failed while it is on screen, and leaves a tile empty when the map is rebuilt while it loads. On a
/// phone network those are ordinary minutes, so this layer keeps its own rules:
///
/// - a request that brings nothing for [StreetTiles.patience] is given up and asked again; a slow one that keeps
///   coming is waited for;
/// - what is on screen is loaded, and nothing around it, also when the screen moved the map as it opened;
/// - a tile that failed is asked again, more slowly each time, for as long as it is on screen;
/// - a tile nobody shows any more is dropped at once, and asking for it later starts afresh;
/// - a street keeps its width where it crosses from one tile to the next;
/// - closer than the last drawn zoom, the streets grow instead of disappearing.
///
/// The reading and drawing parts are not exported by the package. Its version is pinned in pubspec.yaml and
/// test/streets_test.dart covers the rules above, so an update that changes them shows.
// ignore_for_file: implementation_imports
library;

import 'dart:async';
import 'dart:typed_data' show BytesBuilder;

import 'package:flutter/foundation.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart' hide Theme;
import 'package:vector_map_tiles/src/cache/byte_storage_factory.dart';
import 'package:vector_map_tiles/src/cache/caches.dart';
import 'package:vector_map_tiles/src/executors/shared_executor.dart';
import 'package:vector_map_tiles/src/raster/storage_image_cache.dart';
import 'package:vector_map_tiles/src/raster/tile_loader.dart';
import 'package:vector_map_tiles/src/stream/caches_tile_provider.dart';
import 'package:vector_map_tiles/src/stream/tile_processor.dart';
import 'package:vector_map_tiles/src/stream/tile_supplier.dart' as supply;
import 'package:vector_map_tiles/src/stream/tile_supplier_raster.dart';
import 'package:vector_map_tiles/src/stream/tileset_executor_preprocessor.dart';
import 'package:vector_map_tiles/src/stream/tileset_ui_preprocessor.dart';
import 'package:vector_map_tiles/src/stream/translated_tile_request.dart';
import 'package:vector_map_tiles/vector_map_tiles.dart';
import 'package:vector_tile_renderer/vector_tile_renderer.dart'
    show Theme, TilesetPreprocessor;

/// How many tiles are read or drawn at the same time (times two inside the package).
const _concurrency = 4;

/// The closest zoom drawn on its own; closer views enlarge it.
const _lastDrawnZoom = 18;

class StreetLayer extends StatefulWidget {
  const StreetLayer({
    super.key,
    required this.theme,
    required this.source,
    required this.urlTemplate,
    required this.maximumZoom,
    this.patience = StreetTiles.defaultPatience,
  });
  final Theme theme;

  /// The name of the tiles in [theme].
  final String source;
  final String urlTemplate;

  /// The closest zoom the server has.
  final int maximumZoom;
  final Duration patience;
  @override
  State<StreetLayer> createState() => _StreetLayerState();
}

class _StreetLayerState extends State<StreetLayer> with WidgetsBindingObserver {
  late final StreetTiles tiles;
  late final Caches caches;
  late final _StreetImages images;
  late final Timer tidy;
  late MapController map;

  /// The map tells its layers about a new size (its first one too) only after the frame, with the view it had while
  /// that frame was built. When the screen moved the map in between, that news is older than the move it follows:
  /// listened to, it drops the streets on show for those of a view nobody sees, and they stay. So only news of the
  /// view as it is counts; every change brings its own.
  late final _news = TileUpdateTransformer.fromHandlers(
    handleData: (event, out) {
      if (!event.wasTriggeredByTap() && event.mapEvent.camera == map.camera) {
        out.add(event);
      }
    },
  );

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    tiles = StreetTiles(
      widget.urlTemplate,
      maximumZoom: widget.maximumZoom,
      patience: widget.patience,
    );
    final providers = TileProviders({widget.source: tiles});
    final executor = acquireSharedExecutor(concurrency: _concurrency);
    caches = Caches(
      executor: executor,
      providers: providers,
      theme: widget.theme,
      sprites: null,
      ttl: VectorTileLayer.defaultCacheTtl,
      memoryTileCacheMaxSize: VectorTileLayer.defaultTileCacheMaxSize,
      memoryTileDataCacheMaxSize: VectorTileLayer.defaultTileDataCacheMaxSize,
      maxSizeInBytes: VectorTileLayer.defaultCacheMaxSize,
      maxTextCacheSize: VectorTileLayer.defaultTextCacheMaxSize,
      cacheStorage: createByteStorage(null),
    );
    images = _StreetImages(
      TileLoader(
        widget.theme,
        null,
        null,
        _Cutouts(
          CachesTileProvider(
            caches,
            TileProcessor(executor),
            TilesetExecutorPreprocessor(
              TilesetPreprocessor(widget.theme),
              executor,
            ),
            TilesetUiPreprocessor(
              TilesetPreprocessor(widget.theme, initializeGeometry: true),
            ),
          ),
        ),
        RasterTileProvider(
          providers: providers,
          cache: caches.imageLoadingCache,
        ),
        TileOffset.DEFAULT,
        StorageImageCache(widget.theme, caches.storageCache),
        _concurrency,
      ),
    );
    // Old tiles leave the phone's storage once the map has had time to draw.
    tidy = Timer(
      const Duration(seconds: 3),
      () => unawaited(caches.applyConstraints()),
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    map = MapController.of(context);
  }

  @override
  void didHaveMemoryPressure() => caches.didHaveMemoryPressure();

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    tidy.cancel();
    images.dispose();
    caches.dispose();
    releaseSharedExecutor();
    tiles.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => TileLayer(
    maxNativeZoom: _lastDrawnZoom,
    panBuffer: 0,
    evictErrorTileStrategy: EvictErrorTileStrategy.notVisible,
    tileUpdateTransformer: _news,
    tileProvider: images,
  );
}

/// Reads one tile from the Tayarak API, once; [_StreetImages] decides whether to ask again.
class StreetTiles extends VectorTileProvider {
  StreetTiles(
    this.urlTemplate, {
    required this.maximumZoom,
    this.patience = defaultPatience,
    http.Client? client,
  }) : _client = client ?? http.Client();

  /// How long a request may bring nothing.
  static const defaultPatience = Duration(seconds: 12);
  final String urlTemplate;
  final Duration patience;

  /// One client for the whole map: its connection is reused, so a tile does not pay for a new one.
  final http.Client _client;
  @override
  final int maximumZoom;
  @override
  int get minimumZoom => 1;
  @override
  TileOffset get tileOffset => TileOffset.DEFAULT;

  void close() => _client.close();

  @override
  Future<Uint8List> provide(TileIdentity tile) async {
    final uri = Uri.parse(
      urlTemplate
          .replaceFirst('{z}', '${tile.z}')
          .replaceFirst('{x}', '${tile.x}')
          .replaceFirst('{y}', '${tile.y}'),
    );
    final enough = Completer<void>();
    final int status;
    final body = BytesBuilder(copy: false);
    try {
      final answer = await _client
          .send(http.AbortableRequest('GET', uri, abortTrigger: enough.future))
          .timeout(patience);
      status = answer.statusCode;
      await answer.stream.timeout(patience).forEach(body.add);
    } on Exception catch (error) {
      // No network, silence, or a connection cut half way.
      throw ProviderException(message: '$error', retryable: Retryable.retry);
    } finally {
      enough.complete();
    }
    if (status == 200) return body.takeBytes();
    throw ProviderException(
      message: 'Map tile ${tile.key()}: HTTP $status',
      statusCode: status,
      retryable: status == 408 || status == 429 || status >= 500
          ? Retryable.retry
          : Retryable.none,
    );
  }
}

/// Closer than the server's last zoom, a tile is a piece of the last one the server has. Cut exactly at its edges, a
/// street that crosses them would end there and show a notch, so the piece is cut a little larger than it is drawn.
class _Cutouts extends supply.TileProvider {
  _Cutouts(this.tiles);
  final supply.TileProvider tiles;

  @override
  int get maximumZoom => tiles.maximumZoom;

  supply.TileRequest _piece(supply.TileRequest request) =>
      createTranslatedRequest(request, maximumZoom: maximumZoom);

  @override
  Future<supply.TileResponse> provide(supply.TileRequest request) =>
      tiles.provide(_piece(request));

  @override
  Future<supply.TileResponse> provideLocalCopy(supply.TileRequest request) =>
      tiles.provideLocalCopy(_piece(request));
}

/// Draws the tiles the map shows and keeps asking for those that failed.
class _StreetImages extends TileProvider {
  _StreetImages(this.loader);
  final TileLoader loader;

  /// How many places on the map show or wait for a tile. The same tile may be asked for again before the first
  /// asker is gone.
  final _wanted = <TileCoordinates, int>{};
  final _loads = <TileCoordinates, _Load>{};
  final _drawn = <TileCoordinates>{};
  bool _closed = false;

  @override
  bool get supportsCancelLoading => true;

  @override
  ImageProvider getImage(TileCoordinates coordinates, TileLayer options) =>
      getImageWithCancelLoadingSupport(
        coordinates,
        options,
        Completer<void>().future,
      );

  @override
  ImageProvider getImageWithCancelLoadingSupport(
    TileCoordinates coordinates,
    TileLayer options,
    Future<void> cancelLoading,
  ) {
    _wanted.update(coordinates, (n) => n + 1, ifAbsent: () => 1);
    unawaited(cancelLoading.whenComplete(() => _release(coordinates)));
    return _StreetImage(this, coordinates, options);
  }

  void _release(TileCoordinates at) {
    final left = (_wanted[at] ?? 1) - 1;
    if (left > 0) {
      _wanted[at] = left;
      return;
    }
    _wanted.remove(at);
    final load = _loads.remove(at);
    if (load == null) return;
    load.stop();
    // Forgotten now, not when the work notices: whoever asks next must not wait on it.
    _forget(at);
  }

  void _forget(TileCoordinates at) =>
      PaintingBinding.instance.imageCache.evict(_StreetKey(this, at));

  ImageStreamCompleter _start(TileCoordinates at, TileLayer options) {
    final load = _loads[at] = _Load();
    if (_closed) load.stop();
    unawaited(_run(load, at, options));
    return load.picture;
  }

  Future<void> _run(_Load load, TileCoordinates at, TileLayer options) async {
    var failures = 0;
    for (var tries = 0; !load.stopped; tries++) {
      try {
        final image = await loader.loadTile(at, options, () => load.stopped);
        if (identical(_loads[at], load)) _loads.remove(at);
        if (!load.stopped) _drawn.add(at);
        load.picture.show(image);
        return;
      } catch (error, stack) {
        if (load.stopped) return;
        final answer = error is ProviderException ? error.retryable : null;
        // Asked again for as long as it is shown when the network failed. A clear refusal is final; anything else is
        // a tile that cannot be drawn: a few tries, then it is left empty.
        if (answer == Retryable.none || (answer == null && ++failures >= 3)) {
          _loads.remove(at);
          scheduleMicrotask(() => _forget(at));
          load.picture.fail(error, stack);
          return;
        }
        await load.pause(Duration(seconds: tries < 4 ? 1 << tries : 15));
      }
    }
  }

  @override
  void dispose() {
    _closed = true;
    for (final load in _loads.values) {
      load.stop();
    }
    for (final at in {..._loads.keys, ..._drawn}) {
      _forget(at);
    }
    _loads.clear();
    _drawn.clear();
    super.dispose();
  }
}

/// One tile on its way.
class _Load {
  final picture = _Picture();
  bool stopped = false;
  Timer? _timer;
  Completer<void>? _pause;

  Future<void> pause(Duration time) {
    final pause = _pause = Completer<void>();
    _timer = Timer(time, pause.complete);
    return pause.future;
  }

  void stop() {
    stopped = true;
    _timer?.cancel();
    if (_pause?.isCompleted == false) _pause!.complete();
  }
}

class _Picture extends ImageStreamCompleter {
  void show(ImageInfo image) {
    try {
      setImage(image);
    } on StateError {
      image.dispose(); // Nobody shows it any more.
    }
  }

  void fail(Object error, StackTrace stack) => reportError(
    context: ErrorDescription('while drawing a map tile'),
    exception: error,
    stack: stack,
    silent: true,
  );
}

@immutable
class _StreetKey {
  const _StreetKey(this.images, this.at);
  final _StreetImages images;
  final TileCoordinates at;
  @override
  bool operator ==(Object other) =>
      other is _StreetKey && identical(other.images, images) && other.at == at;
  @override
  int get hashCode => Object.hash(identityHashCode(images), at);
}

class _StreetImage extends ImageProvider<_StreetKey> {
  const _StreetImage(this.images, this.at, this.options);
  final _StreetImages images;
  final TileCoordinates at;
  final TileLayer options;

  @override
  Future<_StreetKey> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture(_StreetKey(images, at));

  @override
  ImageStreamCompleter loadImage(_StreetKey key, ImageDecoderCallback decode) =>
      images._start(at, options);
}

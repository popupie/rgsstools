unless defined?(RgsstoolsTextHook)
  module RgsstoolsTextHook
    def self.utf8(text)
      if text.encoding == Encoding::BINARY || (text.encoding == Encoding::UTF_8 && !text.valid_encoding?)
        utf8 = text.dup.force_encoding(Encoding::UTF_8)
        text = utf8.valid_encoding? ? utf8 : text.dup.force_encoding(Encoding::Windows_31J)
      end
      text.encode(Encoding::UTF_8, :invalid => :replace, :undef => :replace)
    end

    def self.emit(source, text)
      return unless text.is_a?(String) && !text.empty?
      text = utf8(text) unless source == "bitmap"
      return if text.strip.empty?
      return if source == "bitmap" && @last_bitmap == text

      @last_bitmap = text if source == "bitmap"
      STDOUT.write("__RGSSTOOLS_TEXT__ #{source} #{text.unpack('H*').first}\n")
      STDOUT.flush
    rescue StandardError
      # A capture error must never interrupt a game script.
    end

    def self.capture_message
      text = if defined?($game_message) && $game_message
        if $game_message.respond_to?(:all_text)
          $game_message.all_text
        elsif $game_message.respond_to?(:texts)
          $game_message.texts.join("\n")
        end
      elsif defined?($game_temp) && $game_temp.respond_to?(:message_text)
        $game_temp.message_text
      end
      emit("message", text)
    rescue StandardError
    end

    # URGE can measure a 24px VL PGothic font as 30px tall. Fit the
    # renderer to the row without changing the game's rectangle or cursor.
    def self.fit_line_font(bitmap, height)
      font = bitmap.font
      size = font.size
      return unless size > 0 && height >= size
      face = Array(font.name).first.to_s
      return unless /\A(?:Default|VL-P?Gothic-Regular|umeplus-gothic)\.ttf\z/i.match?(face)
      measured = bitmap.text_size("Ag").height
      return unless measured > height
      fitted = (size * height / measured).floor
      return if fitted < 6
      font.size = fitted
      [font, size]
    rescue StandardError
      nil
    end

    def self.with_line_font(bitmap, height)
      font, previous = fit_line_font(bitmap, height)
      yield
    ensure
      font.size = previous if font
    end

    # VX Ace measures each character before drawing dialogue. A custom
    # line_height can itself call text_size, so bypass nested measurements.
    def self.measure_window(window, &measure)
      return yield if @measuring || !window.respond_to?(:line_height) || !window.contents
      begin
        @measuring = true
        with_line_font(window.contents, window.line_height, &measure)
      ensure
        @measuring = false
      end
    end

    # VX Ace advances the message cursor one glyph at a time. Measure the
    # converted line the same way before its first glyph, including face
    # indents and icons. Leave custom font and layout commands to the game.
    def self.message_size(window, line, pos)
      bitmap = window.contents
      available = [bitmap.width, window.width - 2 * window.padding].min - pos[:x]
      line = line.gsub(/\eI\[\d+\]/i) { available -= 24; "" }
      line = line.gsub(/\e(?:C\[\d+\]|[.$|!><^])/i, "")
      return if available <= 0 || line.include?("\e")
      font = bitmap.font
      previous = font.size
      with_line_font(bitmap, pos[:height]) do
        measure = lambda { line.each_char.sum { |c| bitmap.text_size(c).width } }
        width = measure.call
        return if width <= available
        size = font.size * available / width
        while size >= 6
          font.size = size
          return size if measure.call <= available
          size -= 1
        end
      end
      nil
    rescue StandardError
      nil
    ensure
      font.size = previous if previous && font.size != previous
    end

    def self.message_character(window, args)
      char, text, pos = args
      return yield unless pos.is_a?(Hash) && char.is_a?(String) && text.is_a?(String)
      if char == "\n" || char == "\f"
        pos.delete(:rgsstools_size)
      elsif char != "\e"
        unless pos.key?(:rgsstools_size)
          pos[:rgsstools_size] = message_size(window, char + text[/\A[^\n\f]*/], pos)
        end
        if pos[:rgsstools_size]
          font = window.contents.font
          previous = font.size
          font.size = pos[:rgsstools_size]
        end
      end
      yield
    ensure
      font.size = previous if previous
    end

    def self.hook_window_method(window, method_name, &around)
      return unless window.method_defined?(method_name) || window.private_method_defined?(method_name)
      original = window.instance_method(method_name)
      key = [window, method_name]
      return if @window_methods[key] == original

      visibility = if window.private_method_defined?(method_name)
        :private
      elsif window.protected_method_defined?(method_name)
        :protected
      else
        :public
      end
      window.class_eval do
        define_method(method_name) do |*args, &block|
          around.call(self, args) { original.bind(self).call(*args, &block) }
        end
        send(visibility, method_name)
      end
      @window_methods[key] = window.instance_method(method_name)
    end

    # Track only text drawn into a Window's contents. Other bitmaps may be
    # offscreen caches, so they belong in the event stream only.
    # Wrap the current implementations directly. Many games alias draw_text
    # and Graphics.update before replacing them, which can recurse with prepend.
    Bitmap.class_eval do
      attr_reader :rgsstools_runs, :rgsstools_revision

      alias_method :rgsstools_draw_text, :draw_text
      def draw_text(*args, &block)
        height = args.length >= 4 ? args[3] : args.first.height
        RgsstoolsTextHook.with_line_font(self, height) do
          result = rgsstools_draw_text(*args, &block)
          RgsstoolsTextHook.record(self, args)
          result
        end
      end

      alias_method :rgsstools_clear, :clear
      def clear
        result = rgsstools_clear
        @rgsstools_runs = nil
        result
      end

      if method_defined?(:clear_rect)
        alias_method :rgsstools_clear_rect, :clear_rect
        def clear_rect(*args)
          result = rgsstools_clear_rect(*args)
          RgsstoolsTextHook.erase(self, args) if @rgsstools_runs
          result
        end
      end

      def rgsstools_change
        yield (@rgsstools_runs ||= {})
        @rgsstools_revision = (@rgsstools_revision || 0) + 1
      end
    end

    def self.rectangle(args)
      rect = args[0]
      args.length >= 4 ? args.first(4) : [rect.x, rect.y, rect.width, rect.height]
    end

    def self.erase(bitmap, args)
      x, y, width, height = rectangle(args)
      bitmap.rgsstools_change do |runs|
        runs.delete_if do |(left, top), (w, h, _)|
          left < x + width && left + w > x && top < y + height && top + h > y
        end
      end
    rescue StandardError
    end

    def self.record(bitmap, args)
      text, align = args.length <= 3 ? args[1, 2] : args[4, 2]
      text = utf8(text.to_s)
      emit("bitmap", text)
      x, y, width, height = rectangle(args)
      metrics = bitmap.text_size(text)
      advance = [width, metrics.width].min
      return unless advance > 0 && height > 0
      x += (width - advance) * align.to_i / 2
      font = bitmap.font
      color = font.color
      return if color.alpha == 0
      rgb = "%02x%02x%02x" % [color.red.to_i, color.green.to_i, color.blue.to_i]
      face = utf8(Array(font.name).first.to_s)
      style = [font.size, font.bold ? 1 : 0, font.italic ? 1 : 0, rgb,
               face.unpack1("H*"), text.unpack1("H*"),
               metrics.respond_to?(:height) ? metrics.height : height].join(",")
      bitmap.rgsstools_change { |runs| runs[[x, y]] = [advance, height, style] }
    rescue StandardError
    end

    @windows = ObjectSpace::WeakMap.new
    def self.watch(window)
      @windows[window] = window
    end

    Window.class_eval do
      alias_method :rgsstools_initialize, :initialize
      def initialize(*args, &block)
        rgsstools_initialize(*args, &block)
        RgsstoolsTextHook.watch(self)
      end
    end

    def self.layout(window, width, height)
      return if window.disposed? || !window.visible || window.contents_opacity == 0
      return if window.respond_to?(:openness) && window.openness < 255
      bitmap = window.contents
      return unless bitmap && !bitmap.disposed? && bitmap.rgsstools_runs
      padding = window.respond_to?(:padding) ? window.padding : 16
      bottom = window.respond_to?(:padding_bottom) ? window.padding_bottom : padding
      x = window.x + padding
      y = window.y + padding
      left, top, right, base = 0, 0, width, height
      viewport = window.viewport
      if viewport
        return if viewport.disposed? || !viewport.visible
        rect = viewport.rect
        x += rect.x - viewport.ox
        y += rect.y - viewport.oy
        left, top = [left, rect.x].max, [top, rect.y].max
        right, base = [right, rect.x + rect.width].min, [base, rect.y + rect.height].min
      end
      [bitmap, bitmap.rgsstools_revision, x - window.ox, y - window.oy,
       [left, x].max, [top, y].max, [right, x + window.width - padding * 2].min,
       [base, y + window.height - padding - bottom].min]
    rescue StandardError
      nil
    end

    # Sample positions at presentation time. Moving or hiding a window
    # does not redraw its bitmap. Send a snapshot only when something changed.
    def self.present
      width, height = Graphics.width, Graphics.height
      windows = []
      @windows.each_key do |window|
        state = layout(window, width, height)
        windows << state if state
      end
      frame = [width, height, windows]
      return if frame == @frame
      @frame = frame
      lines = windows.map do |bitmap, _, x, y, left, top, right, base|
        runs = []
        bitmap.rgsstools_runs.each do |(dx, dy), (w, h, style)|
          l, t = [x + dx, left].max, [y + dy, top].max
          r, b = [x + dx + w, right].min, [y + dy + h, base].min
          runs << [l, t, r - l, b - t, style].join(",") if r > l && b > t
        end
        runs.join(" ")
      end
      STDOUT.write("__RGSSTOOLS_LAYOUT__ #{width} #{height} #{lines.join(';')}\n")
      STDOUT.flush
    rescue StandardError
    end

    Graphics.singleton_class.class_eval do
      alias_method :rgsstools_update, :update
      def update(*args, &block)
        RgsstoolsTextHook.present
        rgsstools_update(*args, &block)
      end
    end

    @window_methods = {}
    @class_watch = TracePoint.new(:end) do |trace|
      if defined?(Window_Message) && trace.self.equal?(Window_Message)
        method_name = case RGSS_VERSION
        when 1 then :refresh
        when 2 then :start_message
        else :process_all_text
        end
        RgsstoolsTextHook.hook_window_method(Window_Message, method_name) do |_, _, &draw|
          RgsstoolsTextHook.capture_message
          draw.call
        end
      elsif defined?(Window_Base) && trace.self.equal?(Window_Base)
        RgsstoolsTextHook.hook_window_method(Window_Base, :draw_text_ex) do |_, args, &draw|
          RgsstoolsTextHook.emit("window", args[2])
          draw.call
        end
        RgsstoolsTextHook.hook_window_method(Window_Base, :text_size) do |window, _, &measure|
          RgsstoolsTextHook.measure_window(window, &measure)
        end
        if defined?(RGSS_VERSION) && RGSS_VERSION == 3
          RgsstoolsTextHook.hook_window_method(Window_Base, :process_character) do |window, args, &draw|
            if defined?(Window_Message) && window.is_a?(Window_Message)
              RgsstoolsTextHook.message_character(window, args, &draw)
            else
              draw.call
            end
          end
        end
      end
    end
    @class_watch.enable
  end
end

set(wire "${CMAKE_CURRENT_LIST_DIR}/../../../tools/embedded_export")
idf_component_register(SRCS "main.c" "camera.c" "panel.c" "${wire}/acrybit_wire.c" INCLUDE_DIRS "${wire}"
    PRIV_REQUIRES esp_lcd esp_driver_spi esp_driver_gpio esp_driver_uart
                  esp_driver_i2c esp_driver_jpeg esp_timer esp_psram esp_video)
if(ACRYBIT_STILLS)
    foreach(view full upper)
        target_add_binary_data(${COMPONENT_LIB} "${ACRYBIT_STILLS}/Acrybit-P4-${view}.p4"
                               BINARY RENAME_TO "${view}")
    endforeach()
    target_compile_definitions(${COMPONENT_LIB} PRIVATE ACRYBIT_STILLS=1)
endif()

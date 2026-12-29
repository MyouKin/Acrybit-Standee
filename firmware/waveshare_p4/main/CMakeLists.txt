set(wire "${CMAKE_CURRENT_LIST_DIR}/../../../tools/embedded_export")
idf_component_register(SRCS "main.c" "camera.c" "panel.c" "${wire}/acrybit_wire.c" INCLUDE_DIRS "${wire}"
    PRIV_REQUIRES esp_lcd esp_driver_spi esp_driver_gpio esp_driver_uart
                  esp_driver_i2c esp_driver_jpeg esp_driver_ppa bootloader_support
                  esp_timer esp_psram esp_video nvs_flash)
if(ACRYBIT_STILLS)
    foreach(view full upper)
        target_add_binary_data(${COMPONENT_LIB} "${ACRYBIT_STILLS}/Acrybit-P4-${view}.p4"
                               BINARY RENAME_TO "${view}")
    endforeach()
    target_compile_definitions(${COMPONENT_LIB} PRIVATE ACRYBIT_STILLS=1)
endif()
if(ACRYBIT_SHOT)
    target_compile_definitions(${COMPONENT_LIB} PRIVATE ACRYBIT_SHOT=1)
endif()
if(ACRYBIT_GALLERY)
    target_sources(${COMPONENT_LIB} PRIVATE "local_style.c" "gallery.c")
    target_include_directories(${COMPONENT_LIB} PRIVATE "${ACRYBIT_GALLERY}")
    target_add_binary_data(${COMPONENT_LIB} "${ACRYBIT_GALLERY}/gallery.bin" BINARY RENAME_TO "gallery")
    target_compile_definitions(${COMPONENT_LIB} PRIVATE ACRYBIT_MESH=1 ACRYBIT_GALLERY=1)
elseif(ACRYBIT_MESH)
    set(ACRYBIT_MESH_ID "" CACHE STRING "Resident mesh ID from character.json")
    string(LENGTH "${ACRYBIT_MESH_ID}" mesh_id_length)
    if(NOT ACRYBIT_MESH_ID MATCHES "^[a-z0-9][a-z0-9_-]*$" OR mesh_id_length GREATER 63)
        message(FATAL_ERROR "ACRYBIT_MESH_ID must be a slug")
    endif()
    target_sources(${COMPONENT_LIB} PRIVATE "local_mesh.c" "local_style.c" "resident.c"
        "${ACRYBIT_MESH}/avatar.c"
        "${EL2D_ROOT}/src/el2d_mesh_renderer.c"
        "${EL2D_ROOT}/src/el2d_mesh_rasterizer.c"
        "${EL2D_ROOT}/src/el2d_framebuffer.c")
    target_include_directories(${COMPONENT_LIB} PRIVATE "${ACRYBIT_MESH}" "${EL2D_ROOT}/include")
    target_compile_definitions(${COMPONENT_LIB} PRIVATE ACRYBIT_MESH=1
        ACRYBIT_MESH_ID="${ACRYBIT_MESH_ID}" EL2D_RENDER_DETAILED_STATS=0)
endif()

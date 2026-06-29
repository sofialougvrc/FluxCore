cmake_minimum_required(VERSION 3.20)
project(FluxCore LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

add_library(lsae_core cpp/src/engine.cpp)
target_include_directories(lsae_core PUBLIC cpp/include)
target_compile_options(lsae_core PRIVATE -O3 -Wall -Wextra -Wpedantic)

if(CMAKE_SYSTEM_PROCESSOR MATCHES "arm64|aarch64")
  target_compile_options(lsae_core PRIVATE -mcpu=apple-m1)
else()
  target_compile_options(lsae_core PRIVATE -mavx2)
endif()

add_executable(native_demo cpp/src/native_demo.cpp)
target_link_libraries(native_demo PRIVATE lsae_core)

add_executable(engine_tests cpp/tests/engine_tests.cpp)
target_link_libraries(engine_tests PRIVATE lsae_core)

enable_testing()
add_test(NAME engine_tests COMMAND engine_tests)
